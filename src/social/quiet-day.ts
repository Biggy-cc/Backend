import { fetchApiFootballScoresByDate, fetchApiFootballFixtureEvents, type ApiFootballScore } from '../api-football/client.js';
import { dbGet, dbRun } from '../db/client.js';
import { isFeaturedMatch, selectFeaturedMatches } from './live-updates.js';
import { renderMatchGraphic } from './graphics.js';
import { fetchPlayerPhoto, scorerId } from './player-photo.js';
import { isSocialAutoMode } from './notify.js';
import { isXConfigured, isXTemporarilyPaused, postTweet, XPostRejectedError, XMediaUploadError } from './x-client.js';

const prompts = [
  'Which football match made you fall in love with the game?',
  'What is the best individual performance you have seen in a match?',
  'Which stadium would you most like to experience on a matchday?',
  'What is your favourite comeback in football?',
  'Which footballer changed the way you think about the game?',
  'What is one match you wish you could watch again for the first time?',
  'Who is the most underrated player you have watched?',
  'What is the best atmosphere you have seen at a football match?',
];
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

/** No assumptions about results or player news: only confirmed finished scores. */
export function quietDayCopy(yesterday: ApiFootballScore[], day: string): { text: string; key: string } {
  const results = selectFeaturedMatches(yesterday.filter(m => ['FT', 'AET', 'PEN'].includes(m.status.toUpperCase()) && m.scoreAvailable && Number.isFinite(m.home) && Number.isFinite(m.away) && m.homeTeam && m.awayTeam), new Set(), 5);
  if (results.length) {
    const match = results[0];
    const score = `${match.homeTeam} ${match.home}–${match.away} ${match.awayTeam}`;
    const question = match.home === match.away ? 'Which side will be happier with the result?' : `What made the difference for ${match.home > match.away ? match.homeTeam : match.awayTeam}?`;
    const text = `Looking back at yesterday: ${score}.\n\n${question}`;
    if (text.length <= 280) return { text, key: `quiet:result:${match.fixtureId}` };
  }
  const index = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400_000) % prompts.length;
  return { text: prompts[index], key: `quiet:prompt:${index}:${day}` };
}

let running = false;
export async function runQuietDay(now = new Date()): Promise<void> {
  if (running || !isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  running = true;
  try {
    const today = dateKey(now);
    // A provider error or empty response is ambiguous; skip instead of declaring a quiet day.
    const fixtures = await fetchApiFootballScoresByDate(today);
    if (!fixtures.length || fixtures.some(isFeaturedMatch)) return;
    const previousDay = dateKey(new Date(now.getTime() - 86400_000));
    const yesterday = await fetchApiFootballScoresByDate(previousDay);
    if (!yesterday.length) return;
    const post = quietDayCopy(yesterday, today);
    const limit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
    const claim = await dbGet<{ dedup_key: string }>(
      "INSERT OR IGNORE INTO social_posts (kind,dedup_key,body,tweet_id,created_at) SELECT ?,?,?,NULL,datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind='live_update' AND created_at >= date('now')) < ? AND NOT EXISTS (SELECT 1 FROM social_posts WHERE dedup_key LIKE 'quiet:%' AND created_at >= datetime('now','-48 hours')) AND (? NOT LIKE 'quiet:prompt:%' OR (NOT EXISTS (SELECT 1 FROM social_posts WHERE dedup_key LIKE 'quiet:prompt:%' AND created_at >= datetime('now','-7 days')) AND NOT EXISTS (SELECT 1 FROM social_posts WHERE dedup_key LIKE 'quiet:prompt:%' AND body = ? AND created_at >= datetime('now','-60 days')))) RETURNING dedup_key",
      'live_update', post.key, post.text, limit, post.key, post.text,
    );
    if (!claim) return;
    try {
      const match = yesterday.find(item => post.key === `quiet:result:${item.fixtureId}`);
      const events = match ? await fetchApiFootballFixtureEvents(match.fixtureId).catch(() => []) : [];
      const playerId = scorerId(events);
      const playerPhoto = playerId ? await fetchPlayerPhoto(playerId) : undefined;
      const graphic = match ? await renderMatchGraphic(match, 'score', undefined, events, undefined, 'Player photo: API-Football', playerPhoto) : undefined;
      const id = await postTweet(post.text, graphic, { throwOnReject: true, requireAllMedia: Boolean(graphic) });
      if (id) await dbRun('UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?', id, post.key);
      else console.error('[social] Quiet-day post outcome unknown; manual review required');
    } catch (error) {
      if (error instanceof XPostRejectedError || error instanceof XMediaUploadError) await dbRun('DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL', post.key);
      else console.error('[social] Quiet-day post outcome unknown; manual review required');
    }
  } finally { running = false; }
}
