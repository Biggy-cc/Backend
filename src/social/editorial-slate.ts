import { fetchApiFootballScoresByDate, type ApiFootballScore } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet, XPostRejectedError } from "./x-client.js";

type Slate = { date: string; fixtures: ApiFootballScore[] };
const cache = new Map<string, { value: Slate | null; expires: number }>();
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
export async function readEditorialSlate(date: string): Promise<Slate | null> {
  const cached = cache.get(date);
  if (cached && Date.now() < cached.expires) return cached.value;
  const row = await dbGet<{ fixtures_json: string }>("SELECT fixtures_json FROM social_editorial_slates WHERE slate_date = ?", date);
  let value: Slate | null = null;
  if (row) {
    try { const fixtures = JSON.parse(row.fixtures_json); if (Array.isArray(fixtures)) value = { date, fixtures }; } catch { /* malformed data is never treated as a slate */ }
  }
  cache.set(date, { value, expires: Date.now() + 5 * 60_000 });
  return value;
}

export function formatDailySlate(slate: Slate): string {
  const fixtures = [...slate.fixtures].sort((a, b) => Date.parse(a.kickoffAt!) - Date.parse(b.kickoffAt!));
  const lines = fixtures.map((match) => {
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(match.kickoffAt!));
    return `${time} · ${match.homeTeam} v ${match.awayTeam}`;
  });
  return `Today's live match coverage with Biggy ⚽\n\n${lines.join("\n")}\n\nWe'll bring you the goals, big moments and full-time reports as they happen. Who are you backing?\n\nKick-offs: UTC.`;
}

/** Rank across the day while keeping at most three planned fixtures in any 150-minute window. */
export function selectDailyCoverage(ranked: ApiFootballScore[], date: string): ApiFootballScore[] {
  const chosen: ApiFootballScore[] = [];
  for (const match of ranked) {
    const start = Date.parse(match.kickoffAt ?? "");
    if (!Number.isFinite(start)) continue;
    const trial = [...chosen, match];
    const starts = trial.map((item) => Date.parse(item.kickoffAt!));
    if (starts.some((at) => starts.filter((time) => time <= at && at < time + 150 * 60_000).length > 3)) continue;
    if (formatDailySlate({ date, fixtures: trial }).length > 280) continue;
    chosen.push(match);
    if (chosen.length >= 6) break;
  }
  return chosen;
}

/** Choose a day's schedule once and announce the same matches we follow. */
export async function runDailySlate(select: (matches: ApiFootballScore[], retained?: Set<number>, limit?: number) => ApiFootballScore[], now = new Date()): Promise<void> {
  if (!isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  const date = dateKey(now);
  let slate = await readEditorialSlate(date);
  if (!slate) {
    const fixtures = (await fetchApiFootballScoresByDate(date)).filter((match) => match.status.toUpperCase() === "NS" && match.kickoffAt && Date.parse(match.kickoffAt) > now.getTime() + 15 * 60_000);
    const chosen = selectDailyCoverage(select(fixtures, new Set(), fixtures.length), date);
    if (!chosen.length) return;
    await dbRun("INSERT OR IGNORE INTO social_editorial_slates (slate_date, fixtures_json) VALUES (?, ?)", date, JSON.stringify(chosen));
    cache.delete(date);
    slate = await readEditorialSlate(date);
    if (!slate) return;
  }
  const text = formatDailySlate(slate);
  if (text.length > 280) { console.error("[social] Daily slate exceeds X post limit; not published", date); return; }
  const daily = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM social_posts WHERE kind = ? AND created_at >= date('now')", "live_update");
  const limit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
  if (Number(daily?.count ?? 0) >= limit) return;
  const key = `slate:${date}`;
  const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", key, text, limit);
  if (!claim) return;
  try {
    const id = await postTweet(text, undefined, { throwOnReject: true });
    if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, key);
    else console.error("[social] Slate post failed or outcome unknown:", date);
  } catch (error) {
    if (error instanceof XPostRejectedError) {
      await dbRun("DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL", key);
      console.error("[social] X rejected the slate; retry later:", date);
    } else console.error("[social] Slate post outcome unknown:", date);
  }
}
