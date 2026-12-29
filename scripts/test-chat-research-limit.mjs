import assert from 'node:assert/strict';
process.env.OPENAI_API_KEY = 'test-only';
process.env.DATABASE_BACKEND = 'd1';
let calls = 0;
globalThis.fetch = async (url, options) => {
  assert.match(String(url), /api\.openai\.com/);
  const body = JSON.parse(options.body);
  calls++;
  if (calls <= 8) return new Response(JSON.stringify({ id: `r${calls}`, output: [{ type: 'function_call', call_id: `c${calls}`, name: 'get_polymarket_football_markets', arguments: JSON.stringify({ team: '', opponent: null }) }] }));
  assert.equal(body.tool_choice, 'none');
  assert.equal(body.input[0].call_id, 'c8');
  assert.match(body.input[0].output, /not performed/);
  return new Response(JSON.stringify({ output_text: 'I could not finish checking Premier League markets. Which match should I check?' }));
};
const { askBiggy } = await import('../dist/chat/assistant.js');
const result = await askBiggy('What of Premier League?', [{role:'user', content:'Which of those matches have Polymarket markets?'}, {role:'assistant', content:'I found no matching markets for the Champions League matches I checked.'}], 'UTC');
assert.match(result.answer, /could not finish/i);
assert.equal(calls, 9);
console.log('Research limit returns a grounded answer');
