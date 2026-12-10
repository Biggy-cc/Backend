import assert from "node:assert/strict";
import { renderMatchGraphic } from "../dist/social/graphics.js";
import { postTweet } from "../dist/social/x-client.js";

const match = { homeTeam: "Team A", awayTeam: "Team B", home: 2, away: 1, status: "2H", elapsed: 67, finished: false, scoreAvailable: true, competition: "Europa League" };
const image = await renderMatchGraphic(match, "score");
assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
assert.ok((await renderMatchGraphic(match, "preview", "Team news")).length > 1000);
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
globalThis.fetch = async (url, options) => {
  calls.push({ url, body: JSON.parse(options.body) });
  return String(url).includes("media/upload") ? new Response("error", { status: 500 }) : new Response(JSON.stringify({ data: { id: "post124" } }), { status: 200 });
};
assert.equal(await postTweet("Live update", image), "post124");
assert.equal(calls[1].body.media, undefined);
console.log("Social graphics and upload checks passed");
