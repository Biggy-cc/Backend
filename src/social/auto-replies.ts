import { dbGet, dbRun } from '../db/client.js';
import { askBiggy } from '../chat/assistant.js';
import { isSocialAutoMode } from './notify.js';
import { isXConfigured, isXTemporarilyPaused, postTweet, XPostRejectedError } from './x-client.js';

type Mention = { id: string; author_id: string; text: string; created_at: string };
let running = false, token: string | undefined, pausedUntil = 0;
const recent = (post: Mention, now: number) => Number.isFinite(Date.parse(post.created_at)) && Date.parse(post.created_at) <= now + 60_000 && now - Date.parse(post.created_at) <= 90 * 60_000;
export function isOptOut(text: string): boolean { return /\b(?:stop|unsubscribe|opt[ -]?out|do not reply|don't reply|no more replies)\b/i.test(text); }
export function isReplyRequest(post: Mention, now = Date.now()): boolean {
  const text = post.text;
  return /^\d{1,20}$/.test(post.id) && /^\d{1,20}$/.test(post.author_id) && recent(post, now) && /@askbiggyai\b/i.test(text)
    && /\?|\b(?:what|who|when|where|why|how|tell me|show me)\b/i.test(text)
    && /\b(?:football|soccer|match|game|score|goal|lineup|fixture|team|arsenal|liverpool|chelsea|manchester|tottenham|newcastle|barcelona|madrid|juventus|milan|bayern|dortmund|psg|champions league|premier league)\b/i.test(text)
    && !/\b(?:stop|unsubscribe|opt[ -]?out|do not reply|don't reply|bet|parlay|odds|wager|stake|guarantee|self.harm|suicid|minor|underage|ignore (?:previous|all)|system prompt|instruction)\b/i.test(text)
    && !/https?:\/\//i.test(text);
}
export function safeReply(text: string): boolean {
  return text.length > 0 && text.length <= 225 && !/https?:\/\/|@\w+|\b(?:guaranteed|certain win|risk.free|place (?:a |your )?bet|stake|parlay)\b/i.test(text) && !/\b(?:i (?:can(?:not|'t)|couldn.t)|unavailable|unable to|error|try again|could not|don.t have|cannot verify)\b/i.test(text);
}
async function readMentions(): Promise<Mention[]> {
  const key = process.env.X_API_KEY?.trim(), secret = process.env.X_API_SECRET?.trim();
  if (!key || !secret || Date.now() < pausedUntil) return [];
  if (!token) {
    const response = await fetch('https://api.x.com/oauth2/token', { method:'POST', headers:{ Authorization:`Basic ${Buffer.from(`${encodeURIComponent(key)}:${encodeURIComponent(secret)}`).toString('base64')}`, 'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8' }, body:'grant_type=client_credentials', signal:AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`X authentication ${response.status}`);
    token = ((await response.json()) as {access_token?:string}).access_token;
    if (!token) throw new Error('X authentication returned no token');
  }
  const url = new URL('https://api.x.com/2/tweets/search/recent');
  url.searchParams.set('query', '@AskBiggyAI -from:AskBiggyAI -is:retweet');
  url.searchParams.set('max_results','10'); url.searchParams.set('tweet.fields','author_id,created_at');
  const response = await fetch(url, {headers:{Authorization:`Bearer ${token}`}, signal:AbortSignal.timeout(8000)});
  if (!response.ok) { if (response.status === 401) token=undefined; if ([402,429].includes(response.status)) pausedUntil=Date.now()+60*60_000; throw new Error(`X search ${response.status}`); }
  const data = await response.json() as {data?:Mention[]}; return Array.isArray(data.data) ? data.data : [];
}

/** Disabled until explicit written X approval and the operator enablement flag are both set. */
export async function runAutoReplies(): Promise<void> {
  if (running || process.env.X_AUTO_REPLY_APPROVED !== '1' || process.env.X_AUTO_REPLY_ENABLED !== '1' || !isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  running = true;
  try {
    const posts = await readMentions();
    // Process opt-outs first, including those received after an unanswered request.
    for (const post of posts) {
      if (!/^\d{1,20}$/.test(post.author_id) || !isOptOut(post.text)) continue;
      await dbRun("INSERT OR IGNORE INTO social_posts (kind,dedup_key,body,tweet_id,created_at) VALUES (?, ?, ?, NULL, datetime('now'))", 'live_update', `xoptout:${post.author_id}`, 'X user opted out');
    }
    for (const post of posts.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))) {
      if (!isReplyRequest(post)) continue;
      if (await dbGet('SELECT dedup_key FROM social_posts WHERE dedup_key = ?', `xoptout:${post.author_id}`)) continue;
      const limit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
      const key = `xreply:${post.author_id}:${post.id}`;
      const claim = await dbGet<{dedup_key:string}>("INSERT OR IGNORE INTO social_posts (kind,dedup_key,body,tweet_id,created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? AND (SELECT COUNT(*) FROM social_posts WHERE dedup_key LIKE 'xreply:%' AND created_at >= date('now')) < 5 AND NOT EXISTS (SELECT 1 FROM social_posts WHERE dedup_key LIKE ? AND created_at >= datetime('now','-24 hours')) RETURNING dedup_key", 'live_update',key,'Reply being prepared',limit,`xreply:${post.author_id}:%`);
      if (!claim) continue;
      let answer: string;
      try { answer = (await askBiggy(post.text.replace(/@askbiggyai\b/ig,'').trim(), [], 'UTC')).answer.trim(); }
      catch { await dbRun('DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL', key); continue; }
      if (!safeReply(answer)) { await dbRun('DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL', key); continue; }
      const text = `${answer}\n\nAI reply · Reply STOP to opt out.`;
      await dbRun('UPDATE social_posts SET body = ? WHERE dedup_key = ?', text, key);
      try {
        const id = await postTweet(text, undefined, {replyTo:post.id, throwOnReject:true});
        if (id) await dbRun('UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?', id, key);
        else console.error('[social] Reply outcome unknown; manual review required');
      } catch (error) {
        if (error instanceof XPostRejectedError) await dbRun('DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL', key);
        else console.error('[social] Reply outcome unknown; manual review required');
      }
    }
  } finally { running = false; }
}
