import assert from "node:assert/strict";
import { scoreUpdate, matchPreview, isFeaturedMatch, selectFeaturedMatches } from "../dist/social/live-updates.js";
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
assert.equal(scoreUpdate(undefined, match), null, "initial snapshots must not be posted");
assert.equal(scoreUpdate(match, match), null, "unchanged scores must not be posted");
const goal = scoreUpdate(match, { ...match, home: 1, elapsed: 15 });
assert.equal(goal.key, "live:123:1:0");
assert.match(goal.text, /Arsenal 1–0 Chelsea/);
assert.match(goal.text, /Goal!/);
const scored = scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", detail: "Normal Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]);
assert.match(scored.text, /A\. Player scores for Arsenal \(14′\)/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", detail: "Own Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]).text, /A\. Player/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", team: { name: "Chelsea" }, player: { name: "A. Player" }, time: { elapsed: 14 } }]).text, /A\. Player/);
assert.doesNotMatch(scoreUpdate(match, { ...match, home: 1, elapsed: 15 }, [{ type: "Goal", team: { name: "Arsenal" }, player: { name: "A. Player" }, time: { elapsed: 2 } }]).text, /A\. Player/);
assert.equal(scoreUpdate(match, { ...match, home: 1, scoreAvailable: false }), null);
assert.equal(scoreUpdate({ ...match, home: 1 }, match), null, "corrections should not be called goals");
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
