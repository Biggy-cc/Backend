import assert from "node:assert/strict";
import axios from "axios";
process.env.API_FOOTBALL_KEY = "test-only";
process.env.API_FOOTBALL_QUOTA_MODE = "paid";
process.env.DATABASE_BACKEND = "d1";
process.env.OPENAI_API_KEY = "test-only";
const calls = [];
axios.defaults.adapter = async (config) => {
  calls.push(config.url);
  let response;
  if (config.url === "/fixtures") response = [{ fixture: { id: 987, date: "2026-12-09T20:00:00Z", status: { short: "FT" } }, league: { id: 2, name: "Champions League", country: "World" }, teams: { home: { id: 1, name: "Alpha" }, away: { id: 2, name: "Beta" } }, goals: { home: 2, away: 1 } }];
  else if (config.url === "/fixtures/events") response = [{ type: "Goal", player: { name: "Scorer" } }];
  else if (config.url === "/fixtures/statistics") response = [{ team: { name: "Alpha" }, statistics: [{ type: "Corner Kicks", value: 7 }] }];
  else throw new Error(`Unexpected request ${config.url}`);
  return { status: 200, statusText: "OK", headers: {}, config, data: { errors: [], response } };
};
let round = 0;
globalThis.fetch = async (_url, options) => {
  const body = JSON.parse(options.body);
  if (++round === 1) {
    assert.equal(body.tool_choice.name, "get_match_events");
    return new Response(JSON.stringify({ id: "r1", output: [{ type: "function_call", call_id: "c1", name: "get_match_events", arguments: JSON.stringify({ home: "Alpha", away: "Beta", matchDate: null }) }] }));
  }
  const details = JSON.parse(body.input[0].output);
  assert.equal(details.match.fixtureId, 987);
  assert.equal(details.statistics[0].statistics[0].value, 7);
  return new Response(JSON.stringify({ output_text: "Alpha took seven corners." }));
};
const { askBiggy } = await import("../dist/chat/assistant.js");
assert.match((await askBiggy("corner kicks?", [{ role: "user", content: "Tell me about Alpha vs Beta" }], "UTC", 987)).answer, /seven corners/);
assert.equal(calls.filter((name) => name === "/fixtures/statistics").length, 1);
console.log("Contextual corner question uses exact fixture statistics.");
