import assert from 'node:assert/strict';
import axios from 'axios';
process.env.API_FOOTBALL_KEY = 'test-only';
process.env.API_FOOTBALL_QUOTA_MODE = 'paid';
const calls = [];
axios.defaults.adapter = async (config) => {
  calls.push({ path: config.url, params: config.params });
  let response = [];
  if (config.url === '/teams') {
    response = config.params.search === 'Coventry'
      ? [{team:{id:900,name:'Coventry City U23'}},{team:{id:901,name:'Coventry City'}}]
      : [{team:{id:902,name:'Brentford'}}];
  }
  return {status:200,statusText:'OK',headers:{},config,data:{errors:[],response}};
};
const { fetchApiFootballMatchContext } = await import('../dist/api-football/client.js');
const result = await fetchApiFootballMatchContext('Coventry', 'Brentford');
assert.equal(result?.home.name, 'Coventry City');
assert.equal(result?.away.name, 'Brentford');
assert.ok(calls.some(c => c.path === '/fixtures' && c.params.team === 901));
assert.ok(!calls.some(c => c.params.team === 900));
assert.ok(calls.some(c => c.path === '/fixtures/headtohead' && c.params.h2h === '901-902'));
console.log('Senior match research does not select Coventry U23');
