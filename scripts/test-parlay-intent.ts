import assert from "node:assert/strict";
import { isParlayRequest, targetParlayOdds } from "../src/chat/intents.js";

assert.equal(isParlayRequest("Give me a go big option", []), true);
assert.equal(isParlayRequest("make a high risk accumulator", []), true);
assert.equal(isParlayRequest("go big odds", [{ role: "user", content: "build a parlay" }]), true);
assert.equal(isParlayRequest("what does go big mean?", []), false);
assert.equal(isParlayRequest("Who has the best odds in this match?", []), false);
assert.equal(targetParlayOdds("Give me 10 odds"), 10);
console.log("Parlay risk intent checks passed");
