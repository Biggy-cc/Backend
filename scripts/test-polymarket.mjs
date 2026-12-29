import assert from 'node:assert/strict';
import {searchFootballMarkets} from '../dist/polymarket/markets.js';
let calls = 0;
const market = {question:'Will Arsenal win?',active:true,closed:false,acceptingOrders:true,outcomes:'["Yes","No"]',outcomePrices:'["0.6","0.4"]',updatedAt:'2026-12-01T10:00:00Z'};
globalThis.fetch=async()=>{calls++; await new Promise(resolve=>setTimeout(resolve,10));return new Response(JSON.stringify({events:[
 {title:'Fulham FC vs. Arsenal FC',slug:'epl-ful-ars',closed:false,tags:[{slug:'soccer'}],markets:[market,{...market,closed:true},{...market,outcomePrices:'["oops","0.4"]'}]},
 {title:'Arsenal FC vs. Fulham FC',slug:'closed',closed:true,tags:[{slug:'soccer'}],markets:[market]},
 {title:'Arsenal basketball',slug:'basketball',closed:false,tags:[{slug:'basketball'}],markets:[market]}
]}),{status:200})};
const [a,b]=await Promise.all([searchFootballMarkets('Arsenal','Fulham'),searchFootballMarkets('Arsenal','Fulham')]);
assert.equal(calls,1); assert.deepEqual(a,b); assert.equal(a.status,'available'); assert.equal(a.events.length,1); assert.equal(a.events[0].markets.length,1); assert.equal(a.events[0].markets[0].outcomes[0].price,0.6); assert.match(a.events[0].url,/polymarket\.com\/event/); assert.match(a.note,/not verified probabilities/);
assert.equal((await searchFootballMarkets('Arsenal','Chelsea')).status,'empty');
globalThis.fetch=async()=>{throw new Error('offline')}; assert.equal((await searchFootballMarkets('Liverpool')).status,'unavailable');
console.log('Polymarket market discovery checks passed');
