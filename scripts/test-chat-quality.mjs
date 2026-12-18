import assert from "node:assert/strict";
import { classifyQuality } from "../dist/chat/quality.js";

assert.deepEqual(classifyQuality("what is the lineup?", "I couldn’t find the lineup."), { intent: "lineup", reason: "unanswered" });
assert.deepEqual(classifyQuality("next fixture?", undefined, true), { intent: "fixtures", reason: "service_error" });
assert.deepEqual(classifyQuality("who scored?", "The match ended 1–1, but I can’t verify the scorers."), { intent: "events", reason: "incomplete" });
assert.equal(classifyQuality("who scored?", "Salah scored in the 12th minute."), null);
assert.equal(classifyQuality("build a parlay", "Parlay research requires an active Biggy Pro or Max subscription."), null);
console.log("Chat quality classification checks passed");
