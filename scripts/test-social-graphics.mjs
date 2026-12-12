import assert from "node:assert/strict";
import { graphicGoals, renderMatchGraphic } from "../dist/social/graphics.js";
import { postTweet } from "../dist/social/x-client.js";

const match = { homeTeam: "Team A", awayTeam: "Team B", home: 2, away: 1, status: "2H", elapsed: 67, finished: false, scoreAvailable: true, competition: "Europa League" };
const image = await renderMatchGraphic(match, "score");
assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
assert.ok((await renderMatchGraphic(match, "preview", "Team news")).length > 1000);
const events = [
  { type: "Goal", detail: "Normal Goal", team: { name: "Team A" }, player: { name: "A. Striker" }, assist: { name: "B. Passer" }, time: { elapsed: 15 } },
  { type: "Goal", detail: "Penalty", team: { name: "Team B" }, player: { name: "C. Scorer" }, time: { elapsed: 45, extra: 2 } },
  { type: "Goal", detail: "Own Goal", team: { name: "Team B" }, player: { name: "D. Defender" }, assist: { name: "Should Not Appear" }, time: { elapsed: 66 } },
  { type: "Goal", detail: "Missed Penalty", player: { name: "Ignored" } },
];
const goals = graphicGoals(match, events);
assert.deepEqual(goals.map((goal) => goal.scorer), ["A. Striker 15′", "C. Scorer 45+2′ (pen)", "D. Defender 66′ (own goal)"]);
assert.equal(goals[0].assist, "B. Passer");
assert.equal(goals[2].assist, undefined);
assert.deepEqual(graphicGoals({ ...match, home: 3 }, events), [], "incomplete events cannot be attributed to the score");
const eventImage = await renderMatchGraphic({ ...match, status: "FT", finished: true }, "score", undefined, events);
assert.ok(eventImage.length > 1000);
Object.assign(process.env, { X_API_KEY: "test", X_API_SECRET: "test", X_ACCESS_TOKEN: "test", X_ACCESS_TOKEN_SECRET: "test" });
const calls = [];
globalThis.fetch = async (url, options) => {
  calls.push({ url, body: JSON.parse(options.body) });
  return String(url).includes("media/upload")
    ? new Response(JSON.stringify({ data: { id: "media123" } }), { status: 200 })
    : new Response(JSON.stringify({ data: { id: "post123" } }), { status: 200 });
};
assert.equal(await postTweet("Live update", image), "post123");
assert.equal(calls[0].body.media_category, "tweet_image");
assert.deepEqual(calls[1].body.media.media_ids, ["media123"]);
calls.length = 0;
assert.equal(await postTweet("Roundup", [image, image], { requireAllMedia: true }), "post123");
assert.equal(calls.filter((call) => String(call.url).includes("media/upload")).length, 2);
assert.deepEqual(calls[2].body.media.media_ids, ["media123", "media123"]);
calls.length = 0;
globalThis.fetch = async (url, options) => {
  calls.push({ url, body: JSON.parse(options.body) });
  return String(url).includes("media/upload") ? new Response("error", { status: 500 }) : new Response(JSON.stringify({ data: { id: "post124" } }), { status: 200 });
};
assert.equal(await postTweet("Live update", image), "post124");
assert.equal(calls[1].body.media, undefined);
calls.length = 0;
await assert.rejects(postTweet("Roundup", [image, image], { requireAllMedia: true }));
assert.ok(calls.every((call) => String(call.url).includes("media/upload")), "incomplete roundup images must not be posted");
console.log("Social graphics and upload checks passed");
