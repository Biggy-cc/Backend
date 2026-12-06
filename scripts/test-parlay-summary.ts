import assert from "node:assert/strict";
import { sanitizeParlaySummary } from "../src/chat/parlay-summary.js";

const actual = sanitizeParlaySummary("A high-risk treble with quoted combined decimal price 16.97. Genoa to win (2.33) is supported by recent form. Tottenham have conceded twice in five. These fixtures are listed for Dec 6; kickoffs have passed, so confirm availability. Over 2.5 goals is uncertain.");
assert.equal(actual, "Genoa to win is supported by recent form. Tottenham have conceded twice in five. Over 2.5 goals is uncertain.");
assert.equal(sanitizeParlaySummary("The total odds are 16.97. The match has already started."), "");
console.log("Parlay summary removes unverified prices and kickoff claims while preserving analysis.");
