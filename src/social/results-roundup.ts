import { fetchApiFootballScoresByDate, type ApiFootballScore } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet, XMediaUploadError, XPostRejectedError } from "./x-client.js";
import { renderResultsGraphic } from "./graphics.js";

const competitions = [
  { name: "Champions League", country: "World" }, { name: "Europa League", country: "World" },
  { name: "Europa Conference League", country: "World" }, { name: "Premier League", country: "England" },
  { name: "La Liga", country: "Spain" }, { name: "Serie A", country: "Italy" },
  { name: "Bundesliga", country: "Germany" }, { name: "Ligue 1", country: "France" },
  { name: "FA Cup", country: "England" }, { name: "Copa del Rey", country: "Spain" },
  { name: "Coppa Italia", country: "Italy" }, { name: "DFB Pokal", country: "Germany" },
  { name: "Coupe de France", country: "France" },
];
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^uefa\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
const terminal = new Set(["FT", "AET", "PEN", "PST", "CANC", "ABD", "AWD", "WO"]);
const final = new Set(["FT", "AET", "PEN"]);

type Roundup = { key: string; text: string; competition: string; date: string; matches: ApiFootballScore[]; page: number; pages: number };
export function buildResultsRoundups(matches: ApiFootballScore[], date: string): Roundup[] {
  const posts: Roundup[] = [];
  for (const competition of competitions) {
    const fixtures = matches.filter((match) => normalize(match.competition ?? "") === normalize(competition.name) && normalize(match.competitionCountry ?? "") === normalize(competition.country));
    if (!fixtures.length || fixtures.some((match) => !terminal.has(match.status.toUpperCase()))) continue;
    const results = fixtures.filter((match) => final.has(match.status.toUpperCase()));
    if (!results.length || results.some((match) => !match.scoreAvailable)) continue;
    // Keep a full competition roundup together: up to four graphics per post.
    for (let offset = 0; offset < results.length; offset += 20) {
      const chunk = results.slice(offset, offset + 20);
      const part = Math.floor(offset / 20) + 1;
      const parts = Math.ceil(results.length / 20);
      const label = `${competition.name} results · ${date} (UTC)${parts > 1 ? ` · ${part}/${parts}` : ""}`;
      const text = `${label}\n\n${chunk.length} completed ${chunk.length === 1 ? "match" : "matches"}. Which result stood out to you?`;
      posts.push({ key: `roundup:${date}:${normalize(competition.name)}:${part}`, text, competition: competition.name, date, matches: chunk, page: part, pages: parts });
    }
  }
  return posts;
}

let running = false;
export async function runResultsRoundups(now = new Date()): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  running = true;
  try {
    const dates = [now.toISOString().slice(0, 10), new Date(now.getTime() - 86400_000).toISOString().slice(0, 10)];
    const daily = await dbGet<{ count: number }>("SELECT COUNT(*) AS count FROM social_posts WHERE kind = ? AND created_at >= date('now')", "live_update");
    const limit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
    let remaining = limit - Number(daily?.count ?? 0);
    for (const date of dates) {
      const roundups = buildResultsRoundups(await fetchApiFootballScoresByDate(date), date);
      for (const post of roundups) {
        if (remaining <= 0 || isXTemporarilyPaused()) return;
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", post.key, post.text, limit);
        if (!claim) continue;
        remaining--;
        let imagesReady = false;
        try {
          const pages = Math.ceil(post.matches.length / 5);
          const graphics = await Promise.all(Array.from({ length: pages }, (_, index) => renderResultsGraphic(post.competition, post.date, post.matches.slice(index * 5, index * 5 + 5), index + 1, pages)));
          imagesReady = true;
          const id = await postTweet(post.text, graphics, { requireAllMedia: true, throwOnReject: true });
          if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, post.key);
          else console.error("[social] Roundup post failed or outcome unknown:", post.key);
        } catch (error) {
          if (!imagesReady || error instanceof XMediaUploadError || error instanceof XPostRejectedError) {
            // No create-post request was made: release the claim for the next scheduled retry.
            await dbRun("DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL", post.key);
            console.error("[social] Roundup not posted; retry later:", post.key);
            return;
          }
          console.error("[social] Roundup post outcome unknown:", post.key);
        }
      }
    }
  } finally { running = false; }
}
