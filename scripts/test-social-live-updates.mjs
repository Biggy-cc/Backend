import assert from "node:assert/strict";
import { scoreUpdate, matchPreview, isFeaturedMatch, selectFeaturedMatches, matchStatistic, redCardReports } from "../dist/social/live-updates.js";
import { formatDailySlate, selectDailyCoverage } from "../dist/social/editorial-slate.js";
const match = { fixtureId: 123, homeTeam: "Arsenal", awayTeam: "Chelsea", home: 0, away: 0, finished: false, status: "1H", elapsed: 12, competition: "Premier League", competitionCountry: "England", scoreAvailable: true };
for (const competition of ["Europa League", "UEFA Europa League", "Champions League", "UEFA Champions League"]) {
  const european = { ...match, competition, competitionCountry: "World", homeTeam: "Unlisted Club", awayTeam: "Another Club" };
  assert.equal(isFeaturedMatch(european), true, `${competition} should cover every fixture`);
  assert.ok(scoreUpdate(european, { ...european, home: 1 }), `${competition} should generate score updates`);
}
assert.equal(isFeaturedMatch({ ...match, competition: "UEFA Youth League", homeTeam: "Unlisted Club", awayTeam: "Another Club" }), false);
const candidates = [
  { ...match, fixtureId: 1, competition: "UEFA Europa League", homeTeam: "Unknown", awayTeam: "Other" },
  { ...match, fixtureId: 2, competition: "UEFA Champions League", homeTeam: "Arsenal", awayTeam: "Chelsea" },
  { ...match, fixtureId: 3, competition: "UEFA Europa League", homeTeam: "AC Milan", awayTeam: "Other" },
  { ...match, fixtureId: 4, competition: "UEFA Europa League", homeTeam: "Unknown", awayTeam: "Other" },
];
assert.deepEqual(selectFeaturedMatches(candidates).map((item) => item.fixtureId), [2, 3, 1]);
assert.deepEqual(selectFeaturedMatches(candidates, new Set([4])).map((item) => item.fixtureId), [4, 2, 3]);
assert.equal(selectFeaturedMatches(candidates, new Set(), 0).length, 0);
assert.match(formatDailySlate({ date: "2026-12-10", fixtures: [{ ...match, kickoffAt: "2026-12-10T18:00:00Z" }] }), /18:00 · Arsenal v Chelsea/);
const sameTime = Array.from({ length: 4 }, (_, index) => ({ ...match, fixtureId: index, kickoffAt: "2026-12-10T18:00:00Z" }));
const later = { ...match, fixtureId: 5, kickoffAt: "2026-12-10T21:00:00Z" };
assert.deepEqual(selectDailyCoverage([...sameTime, later], "2026-12-10").map((item) => item.fixtureId), [0, 1, 2, 5]);
const statistics = [{ team: { name: "Arsenal" }, statistics: [{ type: "Shots on Goal", value: 5 }] }, { team: { name: "Chelsea" }, statistics: [{ type: "Shots on Goal", value: 2 }] }];
assert.match(matchStatistic(match, statistics), /Arsenal 5–2 Chelsea/);
const cornersOnly = [{ team: { name: "Arsenal" }, statistics: [{ type: "Corner Kicks", value: "7" }] }, { team: { name: "Chelsea" }, statistics: [{ type: "Corner Kicks", value: 2 }] }];
assert.match(matchStatistic(match, cornersOnly), /Corners: Arsenal 7–2 Chelsea/);
assert.equal(matchStatistic(match, [{ team: { name: "Arsenal" }, statistics: [{ type: "Corner Kicks", value: null }] }, { team: { name: "Chelsea" }, statistics: [{ type: "Corner Kicks", value: 2 }] }]), null, "missing is not zero");
assert.match(matchStatistic(match, [{ team: { name: "Arsenal" }, statistics: [{ type: "Ball Possession", value: "61%" }] }, { team: { name: "Chelsea" }, statistics: [{ type: "Ball Possession", value: "39%" }] }]), /61%.*39%/);
assert.equal(matchStatistic(match, [{ team: { name: "Arsenal" }, statistics: [] }]), null);
assert.match(scoreUpdate(match, { ...match, status: "HT" }, [], statistics).text, /Shots on target/);
const red = [{ type: "Card", detail: "Second Yellow card", player: { name: "A. Player" }, team: { name: "Arsenal" }, time: { elapsed: 40 } }, { type: "Card", detail: "Yellow Card", player: { name: "B. Player" } }];
assert.match(redCardReports(match, red)[0].text, /A\. Player is sent off after a second yellow/);
assert.equal(redCardReports(match, red).length, 1);
assert.deepEqual(redCardReports({ ...match, scoreAvailable: false }, red), []);
assert.equal(scoreUpdate(undefined, match), null, "initial snapshots must not be posted");
assert.equal(scoreUpdate(match, match), null, "unchanged scores must not be posted");
const goal = scoreUpdate(match, { ...match, home: 1, elapsed: 15 });
assert.equal(goal.key, "live:123:1:0");
assert.match(goal.text, /Arsenal 1–0 Chelsea/);
assert.match(goal.text, /Goal!/);
const scored = scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", detail: "Normal Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]);
assert.match(scored.text, /A\. Player opens the scoring for Arsenal \(14′\)/);
assert.match(scoreUpdate({ ...match, home: 0, away: 1 }, { ...match, home: 1, away: 1 }).text, /level the match/);
assert.match(scoreUpdate({ ...match, home: 1, away: 0 }, { ...match, home: 2, away: 0 }).text, /extend their lead/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", detail: "Own Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]).text, /A\. Player/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", team: { name: "Chelsea" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]).text, /A\. Player/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 2 } }]).text, /A\. Player/);
assert.equal(scoreUpdate(match, { ...match, home: 1, scoreAvailable: false }), null);
const corrected = scoreUpdate({ ...match, home: 1 }, match);
assert.match(corrected.text, /Score update: Arsenal 0–0 Chelsea/);
assert.doesNotMatch(corrected.text, /VAR|Goal!/);
assert.match(scoreUpdate({ ...match, home: 1 }, match, [{ type: "Var", detail: "Goal cancelled", time: { elapsed: 11 } }]).text, /VAR update: A goal has been ruled out\. The score stays Arsenal 0–0 Chelsea/);
assert.doesNotMatch(scoreUpdate({ ...match, home: 1 }, match, [{ type: "Var", detail: "Goal cancelled", time: { elapsed: 11 } }]).text, /incorrect|final score/i);
assert.doesNotMatch(scoreUpdate({ ...match, home: 1 }, match, [{ type: "Var", detail: "Goal cancelled", time: { elapsed: 1 } }]).text, /VAR/);
assert.notEqual(corrected.key, goal.key);
assert.equal(scoreUpdate(match, { ...match, home: 1, competitionCountry: "Botswana" }), null);
assert.equal(scoreUpdate({ ...match, homeTeam: "Bournemouth", awayTeam: "Fulham" }, { ...match, homeTeam: "Bournemouth", awayTeam: "Fulham", home: 1 }), null, "unfeatured matches must not be posted");
assert.equal(scoreUpdate({ ...match, homeTeam: "Arsenal U19" }, { ...match, homeTeam: "Arsenal U19", awayTeam: "Other U19", home: 1 }), null, "youth teams must not inherit the senior club's priority");
assert.match(scoreUpdate(match, { ...match, status: "HT" }).text, /Half-time/);
assert.equal(scoreUpdate({ ...match, status: "HT" }, { ...match, status: "HT" }), null);
assert.match(scoreUpdate(match, { ...match, status: "FT", finished: true }).text, /Full-time/);
assert.equal(scoreUpdate(match, { ...match, status: "PST", finished: true }), null);
const now = Date.parse("2026-12-10T18:00:00Z");
const next = { ...match, status: "NS", kickoffAt: "2026-12-10T19:00:00Z" };
assert.match(matchPreview(next, now).text, /Who are you backing/);
assert.match(matchPreview(next, now, { injuries: { status: "reports_found", checkedAt: "", reports: [{ player: "Test Player", team: "Arsenal", type: "Missing Fixture", reason: "Knee injury" }] } }).text, /Match feed reports: Test Player/);
assert.doesNotMatch(matchPreview(next, now, { injuries: { status: "unavailable", checkedAt: "", reports: [] } }).text, /injur/i);
const report = { status: "reports_found", checkedAt: "", articles: [{ title: "Arsenal team news", source: "Example News", url: "https://example.com/news", publishedAt: "2026-12-10T12:00:00Z" }] };
assert.match(matchPreview(next, now, { reports: report }).text, /Example News: Arsenal team news/);
assert.doesNotMatch(matchPreview(next, now, { reports: { ...report, articles: [{ ...report.articles[0], publishedAt: "2026-12-01T12:00:00Z" }] } }).text, /Example News/);
assert.doesNotMatch(matchPreview(next, now, { reports: { ...report, articles: [{ ...report.articles[0], url: `https://example.com/${"a".repeat(260)}` }] } }).text, /Example News/);
assert.equal(matchPreview({ ...next, status: "TBD" }, now), null);
assert.equal(matchPreview({ ...next, kickoffAt: "2026-12-10T18:10:00Z" }, now), null);
console.log("Live social update checks passed");
