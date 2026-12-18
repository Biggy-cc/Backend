import "dotenv/config";
import { qualityReport } from "../dist/chat/quality.js";

const days = Number(process.argv[2] ?? 7);
const rows = await qualityReport(days);
const nextChecks = {
  lineup: "Reproduce with a recent fixture; inspect lineup lookup, fixture resolution, and competition coverage.",
  odds: "Reproduce with a fixture and market; inspect odds availability, matching, and provider coverage.",
  standings: "Reproduce for the team and competition; inspect season and standings lookup.",
  results: "Reproduce with a date and competition; inspect timezone handling and historical fixtures.",
  fixtures: "Reproduce the schedule request; inspect fixture resolution, date range, and league coverage.",
  events: "Reproduce with a fixture; inspect event and statistics lookup and provider coverage.",
  parlay: "Reproduce with a paid test account; inspect research, selection validation, pricing, and quotas.",
  other: "Investigate with an explicitly consented report or a synthetic reproduction.",
};
console.log(JSON.stringify({ days: Math.min(90, Math.max(1, Math.floor(Number.isFinite(days) ? days : 7))), issues: rows.map((row) => ({ ...row, nextCheck: row.reason === "service_error" ? "Inspect service logs and dependencies, then reproduce safely." : nextChecks[row.intent] })), note: "Signals are heuristic, not verified failures. No question text or identities are stored." }, null, 2));
