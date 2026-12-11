import { fetchApiFootballScoresByDate, type ApiFootballScore } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet } from "./x-client.js";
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
    const label = `${competition.name} results · ${date} (UTC)`;
    const format = (match: ApiFootballScore) => `${match.homeTeam} ${match.home}–${match.away} ${match.awayTeam}${match.status.toUpperCase() === "PEN" ? " (decided on penalties)" : match.status.toUpperCase() === "AET" ? " (aet)" : ""}`;
    const chunks: ApiFootballScore[][] = [[]];
    for (const match of results) {
      const current = chunks[chunks.length - 1];
      if ((`${label}\n${[...current, match].map(format).join("\n")}`.length > 245 || current.length >= 5) && current.length) chunks.push([]);
      chunks[chunks.length - 1].push(match);
    }
    if (chunks.some((chunk) => `${label}\n${chunk.map(format).join("\n")}`.length > 265)) continue;
    chunks.forEach((chunk, index) => {
      const part = chunks.length > 1 ? ` · ${index + 1}/${chunks.length}` : "";
      posts.push({ key: `roundup:${date}:${normalize(competition.name)}:${index + 1}`, text: `${label}${part}\n\n${chunk.map(format).join("\n")}`, competition: competition.name, date, matches: chunk, page: index + 1, pages: chunks.length });
    });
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
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", post.key, post.text);
        if (!claim) continue;
        remaining--;
        try {
          const graphic = await renderResultsGraphic(post.competition, post.date, post.matches, post.page, post.pages).catch((error) => { console.error("[social] Roundup graphic failed:", error instanceof Error ? error.message : "unknown error"); return undefined; });
          const id = await postTweet(post.text, graphic);
          if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, post.key);
          else console.error("[social] Roundup post failed or outcome unknown:", post.key);
        } catch { console.error("[social] Roundup post outcome unknown:", post.key); }
      }
    }
  } finally { running = false; }
}
