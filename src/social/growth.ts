import { dbGet, dbRun } from "../db/client.js";
import { isSocialAutoMode } from "./notify.js";
import { isXConfigured, isXTemporarilyPaused, postTweet, XPostRejectedError } from "./x-client.js";

// A single introduction, not a recurring promotion. Change the version only after
// deliberately reviewing a new introduction and the account's existing posts.
export const INTRO_KEY = "growth:introduction:v1";
export const INTRO_TEXT = `Football moves fast. Keeping up shouldn't be hard. ⚽\n\nBiggy brings you match updates, team news and football answers you can ask follow-up questions about.\n\nWe'd love your feedback. Who do you support?\n\nhttps://askbiggy.com/?utm_source=x&utm_medium=social&utm_campaign=intro`;

/** Shares the existing social-post budget and claim-before-send protection. */
export async function runGrowthIntroduction(): Promise<void> {
  if (!isSocialAutoMode() || !isXConfigured() || isXTemporarilyPaused()) return;
  const limit = Math.min(50, Math.max(1, Number(process.env.X_DAILY_POST_LIMIT) || 20));
  const claim = await dbGet<{ dedup_key: string }>(
    "INSERT OR IGNORE INTO social_posts (kind, dedup_key, body, tweet_id, created_at) SELECT ?, ?, ?, NULL, datetime('now') WHERE (SELECT COUNT(*) FROM social_posts WHERE kind = 'live_update' AND created_at >= date('now')) < ? RETURNING dedup_key",
    "live_update", INTRO_KEY, INTRO_TEXT, limit,
  );
  if (!claim) return;
  try {
    const id = await postTweet(INTRO_TEXT, undefined, { throwOnReject: true });
    if (id) await dbRun("UPDATE social_posts SET tweet_id = ? WHERE dedup_key = ?", id, INTRO_KEY);
    else console.error("[social] Introduction outcome unknown; manual review required");
  } catch (error) {
    if (error instanceof XPostRejectedError) {
      await dbRun("DELETE FROM social_posts WHERE dedup_key = ? AND tweet_id IS NULL", INTRO_KEY);
      console.error("[social] Introduction rejected; retry later");
    } else console.error("[social] Introduction outcome unknown; manual review required");
  }
}
