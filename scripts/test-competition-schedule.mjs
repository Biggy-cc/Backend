import assert from "node:assert/strict";
import axios from "axios";
process.env.API_FOOTBALL_KEY = "test-only";
process.env.API_FOOTBALL_QUOTA_MODE = "paid";
process.env.API_FOOTBALL_DAILY_BUDGET = "100";
process.env.OPENAI_API_KEY = "test-only";
let calls = 0;
axios.defaults.adapter = async (config) => {
  assert.equal(config.url, "/fixtures");
  assert.equal(config.params.league, 2);
  assert.equal(config.params.next, 40);
  calls++;
  const future = new Date(Date.now() + 14 * 86400000).toISOString();
  return { status: 200, statusText: "OK", headers: {}, config, data: { errors: [], response: [
    { fixture: { id: 1, date: future, status: { short: "NS" } }, league: { id: 2, name: "UEFA Champions League" }, teams: { home: { id: 1, name: "Club A" }, away: { id: 2, name: "Club B" } } },
    { fixture: { id: 2, date: future, status: { short: "NS" } }, league: { id: 3, name: "Europa League" }, teams: { home: { id: 3, name: "Club C" }, away: { id: 4, name: "Club D" } } },
  ] } };
};
let modelCalls = 0;
globalThis.fetch = async (_url, options) => {
  const payload = JSON.parse(options.body);
  if (++modelCalls === 1) {
    assert.equal(payload.tool_choice.name, "get_competition_schedule");
    return new Response(JSON.stringify({ id: "test", output: [{ type: "function_call", call_id: "call1", name: "get_competition_schedule", arguments: JSON.stringify({ competition: "UEFA Champions League", country: null }) }] }));
  }
  const result = JSON.parse(payload.input[0].output);
  assert.equal(result.status, "available");
  assert.equal(result.fixtures.length, 1);
  assert.equal(result.fixtures[0].home, "Club A");
  return new Response(JSON.stringify({ output_text: "Club A vs Club B." }));
};
const { askBiggy } = await import("../src/chat/assistant.ts");
const { fetchCompetitionSchedule } = await import("../src/api-football/client.ts");
assert.match((await askBiggy("what's the next shedule for chapions league", [], "Europe/Berlin")).answer, /Club A vs Club B/);
await fetchCompetitionSchedule("UEFA Champions League", null);
assert.equal(calls, 1, "repeat requests should use the shared cache");
console.log("Competition schedule resolves the requested cup, beyond seven days, and caches the result");
