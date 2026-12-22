import "dotenv/config";
import { dbAll } from "../dist/db/client.js";

const rows = await dbAll("SELECT dedup_key, body, tweet_id, created_at FROM social_posts WHERE kind = ? AND created_at >= datetime('now', '-14 days') ORDER BY created_at DESC LIMIT 200", "live_update");
const category = (key) => key.startsWith("growth:") ? "introduction" : key.startsWith("slate:") ? "coverage slate" : key.startsWith("roundup:") ? "results roundup" : key.includes(":preview") ? "match preview" : key.includes(":lineup") ? "lineup" : key.includes(":correction") ? "score correction" : key.startsWith("live:") ? "match update" : "other";
const groups = {};
for (const row of rows) {
  const name = category(row.dedup_key);
  const group = groups[name] ??= { confirmed: 0, unconfirmed: 0 };
  group[row.tweet_id ? "confirmed" : "unconfirmed"]++;
}
console.log(JSON.stringify({ period: "last 14 days", formats: groups, posts: rows.map((row) => ({ format: category(row.dedup_key), date: row.created_at, status: row.tweet_id ? "posted" : "unconfirmed", ...(row.tweet_id ? { url: `https://x.com/AskBiggyAI/status/${row.tweet_id}` } : {}), text: row.body })) }, null, 2));
console.error("This report does not include X impressions, clicks, signups or returning users. Compare tagged-link campaigns with a configured analytics tool; do not infer conversions from posts.");
