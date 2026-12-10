import assert from "node:assert/strict";
import { selectMatchesForDate } from "../src/chat/date-results.js";
import type { ApiFootballScore } from "../src/api-football/client.js";

const row = (fixtureId: number, competition: string, competitionCountry: string, kickoffAt: string): ApiFootballScore => ({ fixtureId, homeTeam: `Home ${fixtureId}`, awayTeam: `Away ${fixtureId}`, home: 2, away: 1, finished: true, status: "FT", scoreAvailable: true, competition, competitionCountry, kickoffAt });
const matches = [
  row(1, "Premier League", "England", "2026-12-01T22:30:00Z"),
  row(2, "Premier League", "England", "2026-12-02T22:30:00Z"),
  row(3, "Premier League", "Egypt", "2026-12-01T22:00:00Z"),
  row(4, "Premier League 2", "England", "2026-12-01T22:00:00Z"),
];
const result = selectMatchesForDate(matches, "2026-12-01", "Europe/Berlin", "Premier League", null);
assert.equal(result.total, 1);
assert.equal(result.matches[0]?.home, "Home 1");
assert.equal(result.matches[0]?.homeScore, 2);
assert.equal(selectMatchesForDate(matches, "2026-12-02", "Europe/Berlin", "EPL", null).matches[0]?.home, "Home 2");
assert.equal(selectMatchesForDate(matches, "2026-12-01", "Europe/Berlin", "Premier League", "Egypt").matches[0]?.home, "Home 3");
assert.equal(selectMatchesForDate(matches, "2026-12-03", "Europe/Berlin", "Premier League", null).total, 0);
const crowded = [...Array.from({ length: 130 }, (_, i) => row(100 + i, "Other", "World", "2026-12-01T19:00:00Z")), { ...row(998, "Youth League", "World", "2026-12-01T16:00:00Z"), homeTeam: "Arsenal U19", awayTeam: "Real Madrid U19" }, { ...row(999, "Champions League", "World", "2026-12-01T20:00:00Z"), homeTeam: "Arsenal", awayTeam: "Real Madrid" }];
const madrid = selectMatchesForDate(crowded, "2026-12-01", "Europe/Berlin", null, null, "Real Madrid");
assert.equal(madrid.total, 1);
assert.equal(madrid.matches[0]?.fixtureId, 999);
assert.equal(madrid.matches[0]?.away, "Real Madrid");
assert.throws(() => selectMatchesForDate(matches, "2026-02-30", "UTC", null, null));
console.log("Date, timezone and competition results checks passed");
