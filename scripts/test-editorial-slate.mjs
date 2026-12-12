import assert from "node:assert/strict";
import { dbGet, dbRun, runMigrations } from "../dist/db/client.js";
import { runDailySlate } from "../dist/social/editorial-slate.js";

await runMigrations();
const date = "2026-12-12";
const fixtures = [{ fixtureId: 123, homeTeam: "Arsenal", awayTeam: "Chelsea", kickoffAt: "2026-12-12T15:00:00Z", status: "NS" }];
await dbRun("INSERT INTO social_editorial_slates (slate_date, fixtures_json) VALUES (?, ?)", date, JSON.stringify(fixtures));
let posts = 0;
globalThis.fetch = async (_url, options) => {
  const body = JSON.parse(options.body);
  assert.match(body.text, /15:00 · Arsenal v Chelsea/);
  posts++;
  return new Response(JSON.stringify({ data: { id: "test-post" } }), { status: 200 });
};
await runDailySlate(() => [], new Date("2026-12-12T09:00:00Z"));
await runDailySlate(() => [], new Date("2026-12-12T10:00:00Z"));
assert.equal(posts, 1, "daily announcement must not be duplicated");
const recorded = await dbGet("SELECT tweet_id FROM social_posts WHERE dedup_key = ?", `slate:${date}`);
assert.equal(recorded.tweet_id, "test-post");
console.log("Editorial slate checks passed");
