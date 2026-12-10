import type { ApiFootballScore } from "../api-football/client.js";

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Keep competition names exact: "Premier League" must not include youth or other countries. */
export function selectMatchesForDate(rows: ApiFootballScore[], date: string, timezone: string, competition: string | null, country: string | null, team: string | null = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error("Invalid date");
  const requestedCompetition = competition ? normalize(competition) : null;
  const league = requestedCompetition === "epl" || requestedCompetition === "english premier league" ? "premier league" : requestedCompetition;
  const requestedCountry = country ? normalize(country) : league === "premier league" ? "england" : null;
  const requestedTeam = team ? normalize(team) : null;
  const matching = rows.filter((row) => {
    if (!row.kickoffAt || !Number.isFinite(Date.parse(row.kickoffAt))) return false;
    if (new Date(row.kickoffAt).toLocaleDateString("en-CA", { timeZone: timezone }) !== date) return false;
    if (league && normalize(row.competition ?? "") !== league) return false;
    if (requestedCountry && normalize(row.competitionCountry ?? "") !== requestedCountry) return false;
    if (team) {
      const matches = (name: string) => { const candidate = normalize(name); return candidate === requestedTeam || (!!requestedTeam && requestedTeam.length >= 4 && candidate.includes(requestedTeam)); };
      if (!matches(row.homeTeam) && !matches(row.awayTeam)) return false;
    }
    return true;
  });
  const exact = requestedTeam ? matching.filter((row) => normalize(row.homeTeam) === requestedTeam || normalize(row.awayTeam) === requestedTeam) : [];
  const selected = exact.length ? exact : matching;
  return { date, timezone, competition, country: requestedCountry, team, total: selected.length, truncated: selected.length > 100, matches: selected.slice(0, 100).map((row) => ({ fixtureId: row.fixtureId, home: row.homeTeam, away: row.awayTeam, homeScore: row.scoreAvailable ? row.home : null, awayScore: row.scoreAvailable ? row.away : null, status: row.status, competition: row.competition, country: row.competitionCountry, kickoffAt: row.kickoffAt })) };
}
