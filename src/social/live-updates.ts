import { fetchApiFootballLiveScores, type ApiFootballScore } from "../api-football/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, postTweet } from "./x-client.js";
import { recordPost, wasPosted } from "./store.js";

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
  if (!LIVE.has(current.status.toUpperCase()) || current.home < previousScore.home || current.away < previousScore.away) return null;
  if (current.home === previousScore.home && current.away === previousScore.away) return null;
  const minute = current.elapsed != null ? `${current.elapsed}′` : current.status === "HT" ? "Half-time" : "Live";
  return { key: `live:${current.fixtureId}:${current.home}:${current.away}`, text: `${current.competition}\n${minute}: ${current.homeTeam} ${current.home}–${current.away} ${current.awayTeam}\n\nAsk Biggy for match context.` };
}

/** Opt-in only. Prime from the shared feed, then post score changes, never an old snapshot. */
export async function runLiveSocialUpdates(): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured()) return;
  running = true;
  try {
    const matches = await fetchApiFootballLiveScores();
    let posted = 0;
    for (const match of matches) {
      const update = scoreUpdate(previous.get(match.fixtureId), match);
      if (!update) { previous.set(match.fixtureId, match); continue; }
      if (await wasPosted(update.key)) { previous.set(match.fixtureId, match); continue; }
      if (posted >= 5) continue;
      const tweetId = await postTweet(update.text);
      if (tweetId) { await recordPost("live_update", update.key, update.text, tweetId); previous.set(match.fixtureId, match); posted++; }
    }
    const liveIds = new Set(matches.map((match) => match.fixtureId));
    for (const id of previous.keys()) if (!liveIds.has(id)) previous.delete(id);
  } finally { running = false; }
}
