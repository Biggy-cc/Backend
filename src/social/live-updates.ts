import { fetchApiFootballLiveScores, fetchApiFootballScoresByDate, fetchApiFootballFixtureEvents, fetchFixtureInjuries, fetchFixtureLineups, type ApiFootballScore, type FixtureInjuryReport } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet } from "./x-client.js";
import { wasPosted } from "./store.js";
import { fetchResearchNews, type ResearchNews } from "../news/google.js";
import { graphicGoals, renderMatchGraphic } from "./graphics.js";

// Small, deliberately explicit launch list. An empty feed is never a score.
const FEATURED = new Set(["champions league", "europa league", "europa conference league", "premier league", "la liga", "serie a", "bundesliga", "ligue 1"]);
const LIVE = new Set(["1H", "2H", "HT", "ET", "BT", "P", "LIVE"]);
const DOMESTIC_COUNTRIES: Record<string, string> = { "premier league": "england", "la liga": "spain", "serie a": "italy", "bundesliga": "germany", "ligue 1": "france" };
// Match selection is intentionally narrower than competition selection.
// Use exact provider names so youth and reserve teams cannot match by accident.
const FEATURED_CLUBS = new Set([
  "arsenal", "chelsea", "liverpool", "manchester city", "manchester united", "tottenham", "newcastle", "aston villa",
  "real madrid", "barcelona", "atletico madrid", "athletic club", "real sociedad",
  "inter", "ac milan", "juventus", "napoli", "as roma", "atalanta",
  "bayern munich", "bayern munchen", "borussia dortmund", "bayer leverkusen", "rb leipzig",
  "paris saint germain", "marseille", "monaco", "ajax", "psv eindhoven", "benfica", "porto", "sporting cp", "celtic", "rangers",
]);
const clubName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function isFeaturedMatch(match: ApiFootballScore): boolean {
  const competition = (match.competition ?? "").toLowerCase().trim().replace(/^uefa\s+/, "").replace(/\s+/g, " ");
  if (!FEATURED.has(competition)) return false;
  if (DOMESTIC_COUNTRIES[competition] && (match.competitionCountry ?? "").toLowerCase() !== DOMESTIC_COUNTRIES[competition]) return false;
  if (competition === "europa league" || competition === "champions league") return true;
  return FEATURED_CLUBS.has(clubName(match.homeTeam)) || FEATURED_CLUBS.has(clubName(match.awayTeam));
}
export function selectFeaturedMatches(matches: ApiFootballScore[], retained: Set<number> = new Set(), limit = 3): ApiFootballScore[] {
  const priority = (match: ApiFootballScore) => {
    const competition = (match.competition ?? "").toLowerCase().replace(/^uefa\s+/, "").trim();
    const competitionWeight: Record<string, number> = { "champions league": 70, "europa league": 55, "premier league": 50, "la liga": 45, "serie a": 40, "bundesliga": 40, "ligue 1": 35, "europa conference league": 25 };
    return (competitionWeight[competition] ?? 0) + (FEATURED_CLUBS.has(clubName(match.homeTeam)) ? 20 : 0) + (FEATURED_CLUBS.has(clubName(match.awayTeam)) ? 20 : 0);
  };
  return matches.filter(isFeaturedMatch).sort((a, b) => Number(retained.has(b.fixtureId)) - Number(retained.has(a.fixtureId)) || priority(b) - priority(a) || a.fixtureId - b.fixtureId).slice(0, limit);
}
const previous = new Map<number, ApiFootballScore>();
const finalEventWait = new Map<number, number>();
let running = false;
let lastPreviewCheck = 0;

export function matchPreview(match: ApiFootballScore, now = Date.now(), news?: { injuries?: FixtureInjuryReport; formations?: string[]; reports?: ResearchNews }): { key: string; text: string } | null {
  if (!isFeaturedMatch(match) || !["NS", "TBD"].includes(match.status.toUpperCase()) || !match.kickoffAt || match.status.toUpperCase() === "TBD") return null;
  const minutes = (Date.parse(match.kickoffAt) - now) / 60_000;
  if (!Number.isFinite(minutes) || minutes < 30 || minutes > 100) return null;
  const injury = news?.injuries?.status === "reports_found" ? news.injuries.reports.find((item) => item.player && item.team && item.reason && item.reason !== "Not specified") : undefined;
  const detail = injury ? `\nMatch feed reports: ${injury.player} (${injury.team}), ${injury.reason}.` : news?.formations?.length === 2 ? `\nMatch feed formations: ${news.formations.join(" · ")}.` : "";
  const base = `${match.competition}\n${match.homeTeam} vs ${match.awayTeam} kicks off soon.${detail}\n\nWho are you backing?`;
  const article = news?.reports?.status === "reports_found" ? news.reports.articles.find((item) => item.source !== "Google News" && /^https:\/\//.test(item.url) && Date.parse(item.publishedAt) <= now && now - Date.parse(item.publishedAt) <= 48 * 60 * 60_000) : undefined;
  // Keep the link intact; omit the report if it would make X truncate it.
  const report = article ? `\n\n${article.source}: ${article.title.slice(0, 100)}\n${article.url}` : "";
  return { key: `live:${match.fixtureId}:preview`, text: report && base.length + report.length <= 280 ? base + report : base };
}

type MatchEvent = Awaited<ReturnType<typeof fetchApiFootballFixtureEvents>>[number];
export function scoreUpdate(previousScore: ApiFootballScore | undefined, current: ApiFootballScore, events: MatchEvent[] = []): { key: string; text: string } | null {
  if (!previousScore || !current.scoreAvailable || !previousScore.scoreAvailable || !isFeaturedMatch(current)) return null;
  const status = current.status.toUpperCase();
  const finished = current.finished && ["FT", "AET", "PEN"].includes(status);
  if ((!LIVE.has(status) && !finished) || current.home < previousScore.home || current.away < previousScore.away) return null;
  const halftime = status === "HT" && previousScore.status.toUpperCase() !== "HT";
  if (!finished && !halftime && current.home === previousScore.home && current.away === previousScore.away) return null;
  const suffix = finished ? "final" : halftime ? "halftime" : `${current.home}:${current.away}`;
  const score = `${current.homeTeam} ${current.home}–${current.away} ${current.awayTeam}`;
  const leader = current.home > current.away ? current.homeTeam : current.away > current.home ? current.awayTeam : null;
  const result = leader ? `${leader} ${finished ? "take the win" : "lead"}.` : `The sides are level.`;
  let headline = finished ? `Full-time: ${score}. ${result}` : halftime ? `Half-time: ${score}. ${result}` : `Goal! ${score}. ${result}`;
  const goals = events.filter((event) => event.type?.toLowerCase() === "goal" && !/missed|disallow|cancel/i.test(event.detail ?? ""));
  const homeDelta = current.home - previousScore.home;
  const awayDelta = current.away - previousScore.away;
  if (!finished && !halftime && homeDelta + awayDelta === 1 && goals.length === current.home + current.away) {
    const last = goals.at(-1);
    const team = homeDelta === 1 ? current.homeTeam : current.awayTeam;
    const minute = last?.time?.elapsed;
    if (last?.player?.name && clubName(last.team?.name ?? "") === clubName(team) && !/own goal/i.test(last.detail ?? "") && minute != null && (current.elapsed == null || Math.abs(current.elapsed - minute) <= 5)) {
      const time = `${minute}${last.time?.extra ? `+${last.time.extra}` : ""}′`;
      headline = `${last.player.name} scores for ${team} (${time})! ${score}. ${result}`;
    }
  }
  return { key: `live:${current.fixtureId}:${suffix}`, text: `${headline}\n\n${current.competition ?? "Football"}${!finished && !halftime && current.elapsed != null ? ` · ${current.elapsed}′` : ""}` };
}

/** Opt-in only. Prime from the shared feed, then post score changes, never an old snapshot. */
export async function runLiveSocialUpdates(): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  running = true;
  try {
    const liveFeed = await fetchApiFootballLiveScores();
    const allLiveIds = new Set(liveFeed.map((match) => match.fixtureId));
    // Reserve slots for tracked matches temporarily absent from the live feed until their result is verified.
    const missingTracked = [...previous.values()].filter((match) => !allLiveIds.has(match.fixtureId) && !match.finished && match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) < 6 * 60 * 60 * 1000);
    const matches = selectFeaturedMatches(liveFeed, new Set(previous.keys()), Math.max(0, 3 - missingTracked.length));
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
    const dailyLimit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
    for (const match of matches) {
      const prior = previous.get(match.fixtureId);
      let update = scoreUpdate(prior, match);
      if (!update) { previous.set(match.fixtureId, match); continue; }
      if (posted >= 5 || Number(daily?.count ?? 0) + posted >= dailyLimit) { previous.set(match.fixtureId, match); continue; }
      // Fetch events only for a detected update, and never hold up a post indefinitely.
      const events = match.home + match.away > 0 ? await Promise.race([fetchApiFootballFixtureEvents(match.fixtureId).catch(() => []), new Promise<MatchEvent[]>((resolve) => setTimeout(() => resolve([]), 2500))]) : [];
      if (match.finished && match.home + match.away > 0 && graphicGoals(match, events).length !== match.home + match.away) {
        const started = finalEventWait.get(match.fixtureId) ?? Date.now();
        finalEventWait.set(match.fixtureId, started);
        // Give the provider one more poll to deliver the final goal events.
        if (Date.now() - started < 60_000) continue;
      }
      update = scoreUpdate(prior, match, events) ?? update;
      // Claim before calling X: an uncertain network failure must never create duplicate posts.
      const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", update.key, update.text);
      if (!claim) { previous.set(match.fixtureId, match); continue; }
      posted++;
      try {
        const graphic = await renderMatchGraphic(match, "score", undefined, events).catch(() => undefined);
        const tweetId = await postTweet(update.text, graphic);
        if (tweetId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", tweetId, update.key);
        else console.error("[social] X post failed or could not be confirmed; manual review required", update.key);
      } catch { console.error("[social] X post outcome unknown; manual review required", update.key); }
      previous.set(match.fixtureId, match);
      finalEventWait.delete(match.fixtureId);
    }
    // At most two previews per sweep; the date feed is already cached and is
    // refreshed at most every 30 minutes by this worker.
    if (Date.now() - lastPreviewCheck >= 30 * 60_000 && Number(daily?.count ?? 0) + posted < dailyLimit) {
      lastPreviewCheck = Date.now();
      const date = new Date().toISOString().slice(0, 10);
      const availableSlots = Math.max(0, 3 - matches.filter((match) => !match.finished).length - missingTracked.length);
      const candidates = selectFeaturedMatches((await fetchApiFootballScoresByDate(date)).filter((match) => matchPreview(match)), new Set(), availableSlots);
      const upcoming: ApiFootballScore[] = [];
      for (const match of candidates) {
        if (!(await wasPosted(`live:${match.fixtureId}:preview`))) upcoming.push(match);
        if (upcoming.length === 2) break;
      }
      const injuryReports = upcoming.length ? await fetchFixtureInjuries(upcoming.map((match) => match.fixtureId)) : new Map<number, FixtureInjuryReport>();
      let previews = 0;
      for (const match of upcoming) {
        const [lineup, reports] = await Promise.all([fetchFixtureLineups(match.fixtureId, match.kickoffAt!), fetchResearchNews(match.homeTeam, match.awayTeam)]);
        const formations = lineup.status === "available" && lineup.teams.length === 2 && lineup.teams.every((team) => team.startingXI.length === 11 && team.formation) ? lineup.teams.map((team) => `${team.team} ${team.formation}`) : undefined;
        const update = matchPreview(match, Date.now(), { injuries: injuryReports.get(match.fixtureId), formations, reports });
        if (!update || previews >= 2 || Number(daily?.count ?? 0) + posted >= dailyLimit) continue;
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", update.key, update.text);
        if (!claim) continue;
        posted++; previews++;
        try {
          const graphicDetail = injuryReports.get(match.fixtureId)?.reports.find((item) => item.player && item.team && item.reason && item.reason !== "Not specified");
          const graphic = await renderMatchGraphic(match, "preview", graphicDetail ? `${graphicDetail.player} (${graphicDetail.team}): ${graphicDetail.reason}` : undefined).catch(() => undefined);
          const tweetId = await postTweet(update.text, graphic);
          if (tweetId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", tweetId, update.key);
          else console.error("[social] X preview failed or could not be confirmed; manual review required", update.key);
        } catch { console.error("[social] X preview outcome unknown; manual review required", update.key); }
      }
    }
    for (const [id, match] of previous) if (!liveIds.has(id) && (match.finished || (match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) >= 6 * 60 * 60 * 1000))) previous.delete(id);
  } finally { running = false; }
}
