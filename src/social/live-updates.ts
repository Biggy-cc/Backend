import { fetchApiFootballLiveScores, fetchApiFootballScoresByDate, fetchApiFootballFixtureEvents, fetchApiFootballFixtureStatistics, fetchFixtureInjuries, fetchFixtureLineups, type ApiFootballScore, type FixtureInjuryReport } from "../api-football/client.js";
import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet, XMediaUploadError } from "./x-client.js";
import { wasPosted } from "./store.js";
import { fetchResearchNews, type ResearchNews } from "../news/google.js";
import { graphicGoals, renderMatchGraphic, renderLineupGraphic } from "./graphics.js";
import { fetchPlayerPhoto, scorerId } from "./player-photo.js";
import { readEditorialSlate } from "./editorial-slate.js";
import { createHash } from "node:crypto";
import { findEditorialPhoto, discoverEditorialPhoto, fetchEditorialPhoto, photoCaption } from "./photo-library.js";
import { fetchClubLineups } from "./club-lineups.js";

// Small, deliberately explicit launch list. An empty feed is never a score.
const FEATURED = new Set(["champions league", "europa league", "europa conference league", "premier league", "la liga", "serie a", "bundesliga", "ligue 1", "fa cup", "copa del rey", "coppa italia", "dfb pokal", "coupe de france"]);
const LIVE = new Set(["1H", "2H", "HT", "ET", "BT", "P", "LIVE"]);
const DOMESTIC_COUNTRIES: Record<string, string> = { "premier league": "england", "la liga": "spain", "serie a": "italy", "bundesliga": "germany", "ligue 1": "france", "fa cup": "england", "copa del rey": "spain", "coppa italia": "italy", "dfb pokal": "germany", "coupe de france": "france" };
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
    const competitionWeight: Record<string, number> = { "champions league": 70, "europa league": 55, "premier league": 50, "fa cup": 46, "copa del rey": 43, "la liga": 45, "serie a": 40, "bundesliga": 40, "ligue 1": 35, "coppa italia": 38, "dfb pokal": 38, "coupe de france": 33, "europa conference league": 25 };
    return (competitionWeight[competition] ?? 0) + (FEATURED_CLUBS.has(clubName(match.homeTeam)) ? 20 : 0) + (FEATURED_CLUBS.has(clubName(match.awayTeam)) ? 20 : 0);
  };
  return matches.filter(isFeaturedMatch).sort((a, b) => Number(retained.has(b.fixtureId)) - Number(retained.has(a.fixtureId)) || priority(b) - priority(a) || a.fixtureId - b.fixtureId).slice(0, limit);
}
const previous = new Map<number, ApiFootballScore>();
const finalEventWait = new Map<number, number>();
const goalEventWait = new Map<number, number>();
const cardWatch = new Map<number, { checkedAt: number; seen: Set<string> }>();
let running = false;
let lastPreviewCheck = 0;
let lastLineupCheck = 0;
let lastClubLineupCheck = 0;

export function lineupReports(match: ApiFootballScore, teams: Array<{ team: string; startingXI: string[] }>, now = Date.now()): Array<{ key: string; text: string; team: string; players: string[] }> {
  const kickoff = Date.parse(match.kickoffAt ?? "");
  if (!Number.isFinite(kickoff) || now < kickoff - 90 * 60_000 || now > kickoff + 20 * 60_000) return [];
  return [match.homeTeam, match.awayTeam].flatMap((name, index) => {
    const team = teams.find((item) => clubName(item.team) === clubName(name));
    if (!team || team.startingXI.length !== 11 || new Set(team.startingXI).size !== 11) return [];
    const text = `Team news: ${name}'s starting XI against ${index ? match.homeTeam : match.awayTeam}:\n\n${team.startingXI.join(", ")}.`;
    return text.length <= 280 ? [{ key: `live:${match.fixtureId}:lineup:${index}`, text, team: name, players: team.startingXI }] : [];
  });
}

/** Use a verified free photo only when both fixture and attribution fit. */
export async function prepareSocialPhoto(match: ApiFootballScore, text: string): Promise<{ text: string; photo?: Buffer }> {
  let asset = findEditorialPhoto(match);
  if (!asset) {
    try { asset = await discoverEditorialPhoto(match); }
    catch (error) { console.warn('[social] Wikimedia search unavailable:', error instanceof Error ? error.message : 'unknown error'); return { text }; }
  }
  if (!asset) return { text };
  const caption = photoCaption(asset, match);
  const withCredit = `${text}\n\n${caption}`;
  if (withCredit.length > 280) return { text };
  try { return { text: withCredit, photo: await fetchEditorialPhoto(asset) }; }
  catch (error) { console.warn('[social] Photo unavailable; using crest graphic:', asset.id, error instanceof Error ? error.message : 'unknown error'); return { text }; }
}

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
export function redCardReports(match: ApiFootballScore, events: MatchEvent[]): Array<{ key: string; text: string }> {
  if (!match.scoreAvailable || !LIVE.has(match.status.toUpperCase())) return [];
  return events.filter((event) => event.type?.toLowerCase() === "card" && /^(red card|second yellow card)$/i.test(event.detail ?? "") && event.player?.name && event.team?.name && event.time?.elapsed != null).map((event) => {
    const time = `${event.time!.elapsed}${event.time!.extra ? `+${event.time!.extra}` : ""}′`;
    const action = /second yellow/i.test(event.detail ?? "") ? "is sent off after a second yellow" : "is sent off";
    const identity = `${event.team!.name}|${event.player!.name}|${time}|${event.detail}`;
    const id = createHash("sha256").update(identity).digest("hex").slice(0, 20);
    return { key: `live:${match.fixtureId}:red:${id}`, text: `Red card! ${event.player!.name} ${action} for ${event.team!.name} (${time}).\n\n${match.homeTeam} ${match.home}–${match.away} ${match.awayTeam} · ${match.competition ?? "Football"}` };
  }).filter((report) => report.text.length <= 280);
}
export function matchStatistic(current: ApiFootballScore, rows: unknown[]): string | null {
  type TeamStats = { team?: { name?: string }; statistics?: Array<{ type?: string; value?: unknown }> };
  const teams = rows.filter((row): row is TeamStats => !!row && typeof row === "object");
  const home = teams.find((row) => clubName(row.team?.name ?? "") === clubName(current.homeTeam));
  const away = teams.find((row) => clubName(row.team?.name ?? "") === clubName(current.awayTeam));
  const value = (team: TeamStats | undefined, name: string) => team?.statistics?.find((item) => item.type?.toLowerCase() === name)?.value;
  const numeric = (input: unknown, percent = false): number | null => {
    if (typeof input !== "number" && (typeof input !== "string" || !(percent ? /^\d{1,3}%$/ : /^\d+$/).test(input))) return null;
    const n = typeof input === "number" ? input : Number(input.replace("%", ""));
    return Number.isFinite(n) && n >= 0 && (!percent || n <= 100) ? n : null;
  };
  const options = [
    { type: "shots on goal", label: "Shots on target", threshold: 2, percent: false },
    { type: "ball possession", label: "Possession", threshold: 10, percent: true },
    { type: "corner kicks", label: "Corners", threshold: 3, percent: false },
    { type: "goalkeeper saves", label: "Saves", threshold: 2, percent: false },
    { type: "total shots", label: "Total shots", threshold: 4, percent: false },
  ].flatMap(option => {
    const h = numeric(value(home, option.type), option.percent);
    const a = numeric(value(away, option.type), option.percent);
    return h === null || a === null ? [] : [{ ...option, home: h, away: a }];
  });
  const chosen = options.find(option => Math.abs(option.home - option.away) >= option.threshold) ?? options[0];
  if (!chosen) return null;
  if (chosen.percent) return `${chosen.label}: ${current.homeTeam} ${chosen.home}%, ${current.awayTeam} ${chosen.away}%.`;
  return `${chosen.label}: ${current.homeTeam} ${chosen.home}–${chosen.away} ${current.awayTeam}.`;
}
export function scoreUpdate(previousScore: ApiFootballScore | undefined, current: ApiFootballScore, events: MatchEvent[] = [], statistics: unknown[] = []): { key: string; text: string } | null {
  if (!previousScore || !current.scoreAvailable || !previousScore.scoreAvailable || !isFeaturedMatch(current)) return null;
  const status = current.status.toUpperCase();
  const finished = current.finished && ["FT", "AET", "PEN"].includes(status);
  if (!LIVE.has(status) && !finished) return null;
  const corrected = current.home < previousScore.home || current.away < previousScore.away;
  if (corrected) {
    const score = `${current.homeTeam} ${current.home}–${current.away} ${current.awayTeam}`;
    const varDecision = [...events].reverse().find((event) => /var/i.test(event.type ?? "") && /no goal|goal (?:cancelled|canceled|disallowed|overturned)/i.test(`${event.detail ?? ""} ${event.comments ?? ""}`) && event.time?.elapsed != null && current.elapsed != null && Math.abs(current.elapsed - event.time.elapsed) <= 10);
    const simpleRemoval = (current.home === previousScore.home - 1 && current.away === previousScore.away) || (current.away === previousScore.away - 1 && current.home === previousScore.home);
    const detail = varDecision && simpleRemoval ? `VAR update: A goal has been ruled out. The score stays ${score}.` : varDecision ? `VAR update: A goal has been ruled out. The score is now ${score}.` : `Score update: ${score}.`;
    return { key: `live:${current.fixtureId}:correction:${previousScore.home}:${previousScore.away}:${current.home}:${current.away}`, text: `${detail}\n\n${current.competition ?? "Football"}${current.elapsed != null && !finished ? ` · ${current.elapsed}′` : ""}` };
  }
  const halftime = status === "HT" && previousScore.status.toUpperCase() !== "HT";
  if (!finished && !halftime && current.home === previousScore.home && current.away === previousScore.away) return null;
  const suffix = finished ? "final" : halftime ? "halftime" : `${current.home}:${current.away}`;
  const score = `${current.homeTeam} ${current.home}–${current.away} ${current.awayTeam}`;
  const leader = current.home > current.away ? current.homeTeam : current.away > current.home ? current.awayTeam : null;
  const result = finished && status === "PEN" ? "The tie was decided on penalties." : leader ? `${leader} ${finished ? "win" : "lead"}.` : `It's level.`;
  let headline = finished ? `Full-time: ${score}. ${result}` : halftime ? `Half-time: ${score}. ${result}` : `Goal! ${score}. ${result}`;
  const goals = events.filter((event) => event.type?.toLowerCase() === "goal" && !/missed|disallow|cancel|shootout/i.test(`${event.detail ?? ""} ${event.comments ?? ""}`));
  const homeDelta = current.home - previousScore.home;
  const awayDelta = current.away - previousScore.away;
  const singleGoal = homeDelta + awayDelta === 1;
  const before = homeDelta === 1 ? previousScore.home - previousScore.away : previousScore.away - previousScore.home;
  const after = homeDelta === 1 ? current.home - current.away : current.away - current.home;
  const goalAction = previousScore.home + previousScore.away === 0 ? "opens the scoring" : before < 0 && after === 0 ? "levels it" : before < 0 && after > 0 ? "puts their side ahead" : before > 0 && after > before ? "extends the lead" : before < 0 && after < 0 ? "pulls one back" : "scores";
  if (!finished && !halftime && homeDelta + awayDelta === 1 && goals.length === current.home + current.away) {
    const last = goals.at(-1);
    const team = homeDelta === 1 ? current.homeTeam : current.awayTeam;
    const minute = last?.time?.elapsed;
    if (last?.player?.name && clubName(last.team?.name ?? "") === clubName(team) && !/own goal/i.test(last.detail ?? "") && minute != null && (current.elapsed == null || Math.abs(current.elapsed - minute) <= 5)) {
      const time = `${minute}${last.time?.extra ? `+${last.time.extra}` : ""}′`;
      const assist = last.assist?.name ? ` ${last.assist.name} provided the assist.` : "";
      headline = `${last.player.name} ${goalAction} for ${team} (${time})! ${score}. ${result}${assist}`;
    }
  }
  if (!finished && !halftime && singleGoal && headline.startsWith("Goal!")) {
    const team = homeDelta === 1 ? current.homeTeam : current.awayTeam;
    const teamAction = previousScore.home + previousScore.away === 0 ? "open the scoring" : before < 0 && after === 0 ? "level the match" : before < 0 && after > 0 ? "go ahead" : before > 0 && after > before ? "extend their lead" : before < 0 && after < 0 ? "pull one back" : "score";
    headline = `Goal! ${team} ${teamAction}. ${score}. ${result}`;
  }
  if ((finished || halftime) && goals.length === current.home + current.away) {
    const scorers = goals.filter((event) => event.player?.name).map((event) => `${event.player!.name}${/own goal/i.test(event.detail ?? "") ? " (og)" : ""}${event.time?.elapsed != null ? ` ${event.time.elapsed}${event.time.extra ? `+${event.time.extra}` : ""}′` : ""}`);
    if (scorers.length) {
      const detail = `\nScorers: ${scorers.join(", ")}.`;
      if (headline.length + detail.length < 190) headline += detail;
    }
  }
  const stat = (finished || halftime) ? matchStatistic(current, statistics) : null;
  if (stat && headline.length + stat.length < 190) headline += `\n${stat}`;
  const prompt = finished ? (leader ? `\n\n${leader} fans, who made the difference for you?` : `\n\n${current.homeTeam} and ${current.awayTeam} fans: which side will be happier with that result?`) : "";
  const text = `${headline}\n\n${current.competition ?? "Football"}${!finished && !halftime && current.elapsed != null ? ` · ${current.elapsed}′` : ""}${prompt}`;
  return { key: `live:${current.fixtureId}:${suffix}`, text: text.length <= 280 ? text : `${score}\n${current.competition ?? "Football"}` };
}

/** Opt-in only. Prime from the shared feed, then post score changes, never an old snapshot. */
export async function runLiveSocialUpdates(): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  running = true;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
    const [currentSlate, yesterdaySlate] = await Promise.all([readEditorialSlate(today), readEditorialSlate(yesterday)]);
    const selected = new Set([...(currentSlate?.fixtures ?? []), ...(yesterdaySlate?.fixtures ?? [])].map((match) => match.fixtureId));
    const liveFeed = (await fetchApiFootballLiveScores()).filter((match) => !currentSlate || selected.has(match.fixtureId) || previous.has(match.fixtureId));
    const allLiveIds = new Set(liveFeed.map((match) => match.fixtureId));
    // Reserve slots for tracked matches temporarily absent from the live feed until their result is verified.
    const missingTracked = [...previous.values()].filter((match) => !allLiveIds.has(match.fixtureId) && !match.finished && match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) < 6 * 60 * 60 * 1000);
    // Allow an explicitly expanded editorial slate to cover a fourth concurrent game.
    // The usual slate selection still limits overlapping fixtures to three.
    const todayIds = new Set((currentSlate?.fixtures ?? []).map((match) => match.fixtureId));
    const plannedLiveCount = liveFeed.filter((match) => todayIds.has(match.fixtureId)).length;
    const coverageLimit = Math.max(3, Math.min(4, plannedLiveCount + missingTracked.filter((match) => todayIds.has(match.fixtureId)).length));
    const matches = selectFeaturedMatches(liveFeed, new Set(previous.keys()), Math.max(0, coverageLimit - missingTracked.length));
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
    // One batched search at most every five minutes during selected matches' pre-kickoff window.
    if (currentSlate && Date.now() - lastClubLineupCheck >= 5 * 60_000 && Number(daily?.count ?? 0) + posted < dailyLimit) {
      lastClubLineupCheck = Date.now();
      const eligible = currentSlate.fixtures.filter((match) => {
        const kickoff = Date.parse(match.kickoffAt ?? "");
        return Number.isFinite(kickoff) && Date.now() >= kickoff - 90 * 60_000 && Date.now() <= kickoff + 20 * 60_000;
      });
      const clubFeed = await fetchClubLineups(eligible);
      for (const result of clubFeed.announcements) {
        const match = eligible.find((item) => item.fixtureId === result.fixtureId);
        if (!match || await wasPosted(`live:${result.fixtureId}:lineup:${result.side}`)) continue;
        const opponent = result.side ? match.homeTeam : match.awayTeam;
        const text = `${result.team} have announced their starting lineup against ${opponent}.\n\nSee the club's team sheet: ${result.url}`;
        const reportKey = `live:${result.fixtureId}:lineup-announcement:${result.side}`;
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", reportKey, text, dailyLimit);
        if (!claim) continue;
        posted++;
        try { const id = await postTweet(text); if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, reportKey); else console.error("[social] Club announcement post outcome unknown:", reportKey); }
        catch { console.error("[social] Club announcement post outcome unknown:", reportKey); }
      }
      for (const result of clubFeed.lineups) {
        const match = eligible.find((item) => item.fixtureId === result.fixtureId);
        if (!match) continue;
        const opponent = result.side ? match.homeTeam : match.awayTeam;
        const text = `${result.team}'s starting XI against ${opponent}:\n\n${result.players.join(", ")}.\n\nClub announcement: ${result.url}`;
        if (text.length > 280) continue;
        const reportKey = `live:${result.fixtureId}:lineup:${result.side}`;
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", reportKey, text, dailyLimit);
        if (!claim) continue;
        posted++;
        try {
          const graphic = await renderLineupGraphic(match, result.team, result.players);
          const id = await postTweet(text, graphic, { requireAllMedia: true });
          if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, reportKey);
          else console.error("[social] Club lineup post failed or outcome unknown:", reportKey);
        } catch (error) { if (error instanceof XMediaUploadError) await dbRun("DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL", reportKey); console.error("[social] Club lineup graphic or post failed:", reportKey); }
      }
    }
    // Lineups are independent of previews and polled only for today's selected coverage.
    if (currentSlate && Date.now() - lastLineupCheck >= 60_000) {
      lastLineupCheck = Date.now();
      for (const match of currentSlate.fixtures) {
        const kickoff = Date.parse(match.kickoffAt ?? "");
        if (!Number.isFinite(kickoff) || Date.now() < kickoff - 90 * 60_000 || Date.now() > kickoff + 20 * 60_000) continue;
        if (Number(daily?.count ?? 0) + posted >= dailyLimit) { console.warn(`[social] Lineup skipped: daily post limit ${dailyLimit}, fixture ${match.fixtureId}`); continue; }
        if (await wasPosted(`live:${match.fixtureId}:lineup:0`) && await wasPosted(`live:${match.fixtureId}:lineup:1`)) continue;
        const lineup = await fetchFixtureLineups(match.fixtureId, match.kickoffAt!);
        console.log(`[social] Lineup check fixture=${match.fixtureId} teams=${match.homeTeam} v ${match.awayTeam} provider=${lineup.status} counts=${lineup.teams.map((team) => `${team.team}:${team.startingXI.length}`).join(",") || "none"}`);
        for (const report of lineupReports(match, lineup.teams)) {
          if (await wasPosted(report.key)) continue;
          let graphic: Buffer;
          try { graphic = await renderLineupGraphic(match, report.team, report.players); }
          catch (error) { console.error("[social] Lineup graphic render failed:", report.key, error instanceof Error ? error.message : "unknown error"); continue; }
          const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", report.key, report.text, dailyLimit);
          if (!claim) continue;
          posted++;
          try {
            const id = await postTweet(report.text, graphic, { requireAllMedia: true });
            if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, report.key);
            else console.error("[social] Lineup post failed or outcome unknown:", report.key);
          } catch (error) { if (error instanceof XMediaUploadError) await dbRun("DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL", report.key); console.error("[social] Lineup graphic or post failed:", report.key); }
        }
      }
    }
    for (const match of matches) {
      const prior = previous.get(match.fixtureId);
      let update = scoreUpdate(prior, match);
      if (!update) { previous.set(match.fixtureId, match); continue; }
      const isCorrection = match.home < prior!.home || match.away < prior!.away;
      if (!isCorrection && (posted >= 5 || Number(daily?.count ?? 0) + posted >= dailyLimit)) { previous.set(match.fixtureId, match); continue; }
      // Fetch events only for a detected update, and never hold up a post indefinitely.
      const [events, statistics] = await Promise.all([
        match.home + match.away > 0 || isCorrection ? Promise.race([fetchApiFootballFixtureEvents(match.fixtureId, 15_000).catch(() => []), new Promise<MatchEvent[]>((resolve) => setTimeout(() => resolve([]), isCorrection ? 2500 : 5000))]) : Promise.resolve([]),
        !isCorrection && (match.finished || match.status.toUpperCase() === "HT") ? Promise.race([fetchApiFootballFixtureStatistics(match.fixtureId).catch(() => []), new Promise<unknown[]>((resolve) => setTimeout(() => resolve([]), 4500))]) : Promise.resolve([]),
      ]);
      if (!isCorrection && match.finished && match.home + match.away > 0 && graphicGoals(match, events).length !== match.home + match.away) {
        const started = finalEventWait.get(match.fixtureId) ?? Date.now();
        finalEventWait.set(match.fixtureId, started);
        // Give the provider one more poll to deliver the final goal events.
        if (Date.now() - started < 60_000) continue;
      }
      update = scoreUpdate(prior, match, events, statistics) ?? update;
      const newGoal = !match.finished && match.status.toUpperCase() !== "HT" && match.home + match.away > prior!.home + prior!.away;
      // The same score can be reached again after a goal was overturned.
      if (newGoal && await wasPosted(update.key) && await wasPosted(`live:${match.fixtureId}:correction:${match.home}:${match.away}:${prior!.home}:${prior!.away}`)) {
        update = { ...update, key: `live:${match.fixtureId}:goal-after-correction:${match.home}:${match.away}:${match.elapsed ?? "unknown"}` };
      }
      const verifiedGoals = newGoal ? graphicGoals(match, events) : [];
      if (newGoal && (verifiedGoals.length !== match.home + match.away || verifiedGoals.some((goal) => goal.scorer.startsWith("Scorer not supplied")))) {
        const started = goalEventWait.get(match.fixtureId) ?? Date.now();
        goalEventWait.set(match.fixtureId, started);
        // The score feed often leads the event feed. Try again on the next poll.
        if (Date.now() - started < 120_000) continue;
        if (update.text.length + 30 <= 280) update = { ...update, text: `${update.text}\nScorer awaiting confirmation.` };
      }
      // Only show a player when the event feed agrees with the current score.
      const completeGoals = graphicGoals(match, events);
      const playerId = !isCorrection && newGoal && !match.finished && match.home + match.away > 0 && completeGoals.length === match.home + match.away
        ? scorerId(events, true) : undefined;
      const playerPhoto = playerId ? await fetchPlayerPhoto(playerId) : undefined;
      const shouldRender = !isCorrection && (match.finished || (newGoal && Boolean(playerPhoto)));
      const graphic = shouldRender ? await renderMatchGraphic(match, "score", undefined, events, undefined, playerPhoto ? "Player photo: API-Football" : undefined, playerPhoto).catch(() => undefined) : undefined;
      // Claim before calling X: an uncertain network failure must never create duplicate posts.
      const claim = isCorrection
        ? await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", update.key, update.text)
        : await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", update.key, update.text, dailyLimit);
      if (!claim) { previous.set(match.fixtureId, match); continue; }
      posted++;
      try {
        // Keep score updates moving even when a player image is unavailable.
        const original = isCorrection ? await dbGet<{ tweet_id: string | null }>("SELECT tweet_id FROM social_posts WHERE dedup_key = ?", `live:${match.fixtureId}:${prior!.home}:${prior!.away}`) : undefined;
        const tweetId = await postTweet(update.text, graphic, original?.tweet_id ? { replyTo: original.tweet_id } : undefined);
        if (tweetId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", tweetId, update.key);
        else console.error("[social] X post failed or could not be confirmed; manual review required", update.key);
        if (isCorrection && original?.tweet_id) {
          const standaloneKey = `${update.key}:post`;
          const standalone = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) VALUES (?, ?, ?, NULL, datetime('now')) RETURNING dedup_key", "live_update", standaloneKey, update.text);
          if (standalone) {
            const postId = await postTweet(update.text);
            if (postId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", postId, standaloneKey);
            else console.error("[social] Standalone correction outcome unknown; manual review required", standaloneKey);
          }
        }
      } catch { console.error("[social] X post outcome unknown; manual review required", update.key); }
      previous.set(match.fixtureId, match);
      finalEventWait.delete(match.fixtureId);
      goalEventWait.delete(match.fixtureId);
    }
    // Key non-goal moments: check events for the selected matches every three minutes.
    // The first observation establishes a baseline so old cards aren't reposted on startup.
    for (const match of matches.filter((item) => LIVE.has(item.status.toUpperCase()) && item.scoreAvailable)) {
      const state = cardWatch.get(match.fixtureId);
      if (state && Date.now() - state.checkedAt < 3 * 60_000) continue;
      const events = await Promise.race([fetchApiFootballFixtureEvents(match.fixtureId).catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500))]);
      if (!events) continue;
      const reports = redCardReports(match, events);
      const seen = state?.seen ?? new Set<string>();
      cardWatch.set(match.fixtureId, { seen, checkedAt: Date.now() });
      for (const report of reports) {
        const fresh = state && !seen.has(report.key);
        seen.add(report.key);
        if (!fresh || posted >= 5 || Number(daily?.count ?? 0) + posted >= dailyLimit) continue;
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", report.key, report.text, dailyLimit);
        if (!claim) continue;
        posted++;
        try {
          const id = await postTweet(report.text);
          if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, report.key);
          else console.error("[social] Red-card post failed or outcome unknown:", report.key);
        } catch { console.error("[social] Red-card post outcome unknown:", report.key); }
      }
    }
    // At most two previews per sweep; the date feed is already cached and is
    // refreshed at most every 30 minutes by this worker.
    if (Date.now() - lastPreviewCheck >= 30 * 60_000 && Number(daily?.count ?? 0) + posted < dailyLimit) {
      lastPreviewCheck = Date.now();
      const date = new Date().toISOString().slice(0, 10);
      const availableSlots = Math.max(0, 3 - matches.filter((match) => !match.finished).length - missingTracked.length);
      const candidates = selectFeaturedMatches((await fetchApiFootballScoresByDate(date)).filter((match) => matchPreview(match) && (!currentSlate || selected.has(match.fixtureId))), new Set(), availableSlots);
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
        let update = matchPreview(match, Date.now(), { injuries: injuryReports.get(match.fixtureId), formations, reports });
        if (!update || previews >= 2 || Number(daily?.count ?? 0) + posted >= dailyLimit) continue;
        const prepared = await prepareSocialPhoto(match, update.text);
        const graphicDetail = injuryReports.get(match.fixtureId)?.reports.find((item) => item.player && item.team && item.reason && item.reason !== "Not specified");
        const graphic = await renderMatchGraphic(match, "preview", graphicDetail ? `${graphicDetail.player} (${graphicDetail.team}): ${graphicDetail.reason}` : undefined, [], prepared.photo).catch(() => undefined);
        update = { ...update, text: graphic ? prepared.text : update.text };
        const claim = await dbGet<{ dedup_key: string }>("INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key", "live_update", update.key, update.text, dailyLimit);
        if (!claim) continue;
        posted++; previews++;
        try {
          const tweetId = await postTweet(update.text, graphic);
          if (tweetId) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", tweetId, update.key);
          else console.error("[social] X preview failed or could not be confirmed; manual review required", update.key);
        } catch { console.error("[social] X preview outcome unknown; manual review required", update.key); }
      }
    }
    for (const [id, match] of previous) if (!liveIds.has(id) && (match.finished || (match.kickoffAt && Date.now() - Date.parse(match.kickoffAt) >= 6 * 60 * 60 * 1000))) { previous.delete(id); cardWatch.delete(id); finalEventWait.delete(id); }
  } finally { running = false; }
}
