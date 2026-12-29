import assert from 'node:assert/strict';
process.env.OPENAI_API_KEY = 'test-only';
process.env.DATABASE_BACKEND = 'd1';
let calls = 0;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('https://gamma-api.polymarket.com/')) return new Response(JSON.stringify({events:[{title:'Fulham FC vs. Arsenal FC',slug:'epl-ful-ars',closed:false,tags:[{slug:'soccer'}],markets:[{question:'Will Arsenal win?',outcomes:'["Yes","No"]',outcomePrices:'["0.6","0.4"]',active:true,closed:false,acceptingOrders:true}]}]}));
  const body = JSON.parse(options.body); calls++;
  if (calls === 1) {
    assert.equal(body.tool_choice.name,'get_polymarket_football_markets');
    return new Response(JSON.stringify({id:'r1',output:[{type:'function_call',call_id:'c1',name:'get_polymarket_football_markets',arguments:JSON.stringify({team:'Arsenal',opponent:'Fulham'})}]}));
  }
  const market = JSON.parse(body.input[0].output);
  assert.equal(market.status,'available'); assert.equal(market.events[0].markets[0].outcomes[0].price,0.6);
  return new Response(JSON.stringify({output_text:'Polymarket displays 60% for Arsenal to win.'}));
};
const {askBiggy} = await import('../dist/chat/assistant.js');
assert.match((await askBiggy('What are the Polymarket odds for Arsenal vs Fulham?', [], 'UTC')).answer,/60%/);
console.log('Polymarket chat tool routing passed');
