import { fetchApiFootballLiveScores, fetchApiFootballScoresByDate, type ApiFootballScore } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, postTweet } from "./x-client.js";

// Small, deliberately explicit launch list. An empty feed is never a score.
const FEATURED = new Set(["champions league", "europa league", "europa conference league", "premier league", "la liga", "serie a", "bundesliga", "ligue 1"]);
const LIVE = new Set(["1H", "2H", "HT", "ET", "BT", "P", "LIVE"]);
const DOMESTIC_COUNTRIES: Record<string, string> = { "premier league": "england", "la liga": "spain", "serie a": "italy", "bundesliga": "germany", "ligue 1": "france" };
const previous = new Map<number, ApiFootballScore>();
let running = false;

export function scoreUpdate(previousScore: ApiFootballScore | undefined, current: ApiFootballScore): { key: string; text: string } | null {
  const competition = (current.competition ?? "").toLowerCase();
  if (!previousScore || !current.scoreAvailable || !previousScore.scoreAvailable || !FEATURED.has(competition)) return null;
  if (DOMESTIC_COUNTRIES[competition] && (current.competitionCountry ?? "").toLowerCase() !== DOMESTIC_COUNTRIES[competition]) return null;
  const status = current.status.toUpperCase();
  const finished = current.finished && ["FT", "AET", "PEN"].includes(status);
  if ((!LIVE.has(status) && !finished) || current.home < previousScore.home || current.away < previousScore.away) return null;
  const halftime = status === "HT" && previousScore.status.toUpperCase() !== "HT";
  if (!finished && !halftime && current.home === previousScore.home && current.away === previousScore.away) return null;
  const moment = finished ? "Full-time" : status === "HT" ? "Half-time" : current.elapsed != null ? `${current.elapsed}′` : "Live";
  const suffix = finished ? "final" : halftime ? "halftime" : `${current.home}:${current.away}`;
  return { key: `live:${current.fixtureId}:${suffix}`, text: `${current.competition}\n${moment}: ${current.homeTeam} ${current.home}–${current.away} ${current.awayTeam}\n\nAsk Biggy for match context.` };
}

/** Opt-in only. Prime from the shared feed, then post score changes, never an old snapshot. */
export async function runLiveSocialUpdates(): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured()) return;
  running = true;
  try {
    const matches = await fetchApiFootballLiveScores();
    const liveIds = new Set(matches.map((match) => match.fixtureId));
    // A match leaving the live feed is not proof of full time. Check its dated result.
    const missing = [...previous.values()].filter((match) => !liveIds.has(match.fixtureId) && match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) < 6 * 60 * 60 * 1000);
    const dates = [...new Set(missing.map((match) => match.kickoffAt!.slice(0, 10)))];
    for (const date of dates) {
      const results = await fetchApiFootballScoresByDate(date);
      matches.push(...results.filter((result) => result.finished && missing.some((item) => item.fixtureId === result.fixtureId)));
    }
    let posted = 0;
    const daily = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM social_posts WHERE kind = ? AND created_at >= date('now')", "live_update");
    const dailyLimit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 10));
    for (const match of matches) {
      const update = scoreUpdate(previous.get(match.fixtureId), match);
      if (!update) { previous.set(match.fixtureId, match); continue; }
      if (posted >= 5 || Number(daily?.count ?? 0) + posted >= dailyLimit) continue;
      // Claim before calling X: an uncertain network failure must never create duplicate posts.
      const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", update.key, update.text);
      if (!claim) { previous.set(match.fixtureId, match); continue; }
      posted++;
      try {
        const tweetId = await postTweet(update.text);
        if (tweetId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", tweetId, update.key);
        else console.error("[social] X post failed or could not be confirmed; manual review required", update.key);
      } catch { console.error("[social] X post outcome unknown; manual review required", update.key); }
      previous.set(match.fixtureId, match);
    }
    for (const [id, match] of previous) if (!liveIds.has(id) && (match.finished || (match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) >= 6 * 60 * 60 * 1000))) previous.delete(id);
  } finally { running = false; }
}
