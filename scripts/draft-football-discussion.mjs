import 'dotenv/config';
import {fetchApiFootballScoresByDate} from '../dist/api-football/client.js';
import {discussionDrafts} from '../dist/social/discussion-drafts.js';
const date=process.argv[2];
if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error('Usage: node scripts/draft-football-discussion.mjs YYYY-MM-DD (UTC)'); process.exit(1); }
const drafts=discussionDrafts(await fetchApiFootballScoresByDate(date));
console.log(JSON.stringify({date, drafts},null,2));
console.error('Internal ideas only. Verify the match and read the conversation before writing a reply. This tool sends nothing.');
