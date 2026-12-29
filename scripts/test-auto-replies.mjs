import assert from 'node:assert/strict';
import {runMigrations, dbGet} from '../dist/db/client.js';
import {isReplyRequest, isOptOut, safeReply, runAutoReplies} from '../dist/social/auto-replies.js';
process.env.OPENAI_API_KEY='test';
const now = new Date().toISOString();
const request = {id:'123456789',author_id:'987654321',text:'@AskBiggyAI what is the Arsenal match score?',created_at:now};
assert.equal(isReplyRequest(request),true);
assert.equal(isReplyRequest({...request,text:'Arsenal are great!'}),false);
assert.equal(isReplyRequest({...request,text:'@AskBiggyAI STOP football?'}),false);
assert.equal(isReplyRequest({...request,text:'@AskBiggyAI which football bet is guaranteed?'}),false);
assert.equal(isReplyRequest({...request,created_at:'2000-01-01T00:00:00Z'}),false);
assert.equal(isOptOut('@AskBiggyAI STOP'),true);
assert.equal(safeReply('A guaranteed win!'),false);
assert.equal(safeReply('I cannot verify that.'),false);
await runMigrations();
let searches=0, publishes=0;
globalThis.fetch=async (url, opts={})=>{
  const u=String(url);
  if(u.includes('/oauth2/token')) return new Response(JSON.stringify({access_token:'test'}));
  if(u.includes('/tweets/search/recent')) {searches++; return new Response(JSON.stringify({data:[request,{...request,id:'111',author_id:'222',text:'@AskBiggyAI STOP'}]}));}
  if(u.includes('api.openai.com')) return new Response(JSON.stringify({output_text:'Arsenal are level at half-time.'}));
  if(u.includes('/2/tweets')) {publishes++; assert.equal(JSON.parse(opts.body).reply.in_reply_to_tweet_id,request.id); return new Response(JSON.stringify({data:{id:'999'}}));}
  throw new Error('Unexpected mocked URL');
};
await runAutoReplies(); assert.equal(searches,0,'approval and enablement are required');
process.env.X_AUTO_REPLY_APPROVED='1'; process.env.X_AUTO_REPLY_ENABLED='1';
await runAutoReplies(); await runAutoReplies();
assert.equal(publishes,1,'never reply twice to one interaction');
assert.ok(await dbGet('SELECT dedup_key FROM social_posts WHERE dedup_key = ?', 'xoptout:222'));
assert.equal((await dbGet('SELECT tweet_id FROM social_posts WHERE dedup_key = ?',`xreply:${request.author_id}:${request.id}`)).tweet_id,'999');
console.log('Auto-reply opt-in, opt-out and deduplication checks passed');
