import assert from "node:assert/strict";
import { isMatchStatisticsRequest } from "../dist/chat/intents.js";
for (const query of ["stats?", "match statistics", "how many corners?", "who's dominating?", "passes", "goalkeeper saves", "yellow cards?", "Which players had the highest ratings?"]) assert.equal(isMatchStatisticsRequest(query), true, query);
for (const query of ["who won?", "build a parlay", "when is United playing?"]) assert.equal(isMatchStatisticsRequest(query), false, query);
console.log("Match statistics intent tests passed");
