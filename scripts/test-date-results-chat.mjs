import assert from "node:assert/strict";
import axios from "axios";

process.env.API_FOOTBALL_KEY = "test-only";
process.env.API_FOOTBALL_QUOTA_MODE = "paid";
process.env.API_FOOTBALL_DAILY_BUDGET = "100";
process.env.OPENAI_API_KEY = "test-only";
let providerCalls = 0;
axios.defaults.adapter = async (config) => {
  assert.equal(config.url, "/fixtures");
  assert.equal(config.params.date, "2026-12-01");
  assert.equal(config.params.timezone, "Europe/Berlin");
  providerCalls++;
  return { status: 200, statusText: "OK", headers: {}, config, data: { errors: [], response: [
    { fixture: { id: 1, date: "2026-12-01T20:00:00+01:00", status: { short: "FT" } }, league: { name: "Premier League", country: "England" }, teams: { home: { id: 1, name: "Club A" }, away: { id: 2, name: "Club B" } }, goals: { home: 2, away: 1 } },
    { fixture: { id: 2, date: "2026-12-01T20:00:00+01:00", status: { short: "FT" } }, league: { name: "Premier League 2", country: "England" }, teams: { home: { id: 3, name: "Youth A" }, away: { id: 4, name: "Youth B" } }, goals: { home: 5, away: 1 } },
  ] } };
};
let modelCalls = 0;
globalThis.fetch = async (_url, options) => {
  const payload = JSON.parse(options.body);
  modelCalls++;
  if (modelCalls === 1) {
    assert.equal(payload.tool_choice.name, "get_matches_by_date");
    return new Response(JSON.stringify({ id: "test", output: [{ type: "function_call", call_id: "call1", name: "get_matches_by_date", arguments: JSON.stringify({ date: "2026-12-01", competition: "Premier League", country: "England" }) }] }));
  }
  const result = JSON.parse(payload.input[0].output);
  assert.equal(result.date, "2026-12-01");
  assert.equal(result.total, 1);
  assert.equal(result.matches[0].home, "Club A");
  assert.equal(result.matches[0].homeScore, 2);
  return new Response(JSON.stringify({ output_text: "Club A 2–1 Club B." }));
};
const { askBiggy } = await import("../src/chat/assistant.ts");
assert.match((await askBiggy("What Premier League match was played yesterday?", [], "Europe/Berlin")).answer, /Club A 2–1 Club B/);
assert.equal(providerCalls, 1);
console.log("Date results chat uses the correct provider lookup and returns league scores");
