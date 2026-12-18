import { dbAll, dbRun } from "../db/client.js";

export type QualityIntent = "lineup" | "odds" | "standings" | "results" | "fixtures" | "events" | "parlay" | "other";
export type QualityReason = "service_error" | "unanswered" | "incomplete";

/** Fixed labels only: questions, answers, account IDs and IP addresses are never stored. */
export function classifyQuality(message: string, answer?: string, failed = false): { intent: QualityIntent; reason: QualityReason } | null {
  const intent: QualityIntent = /\b(parlay|parley|acca|accumulator)\b/i.test(message) ? "parlay" : /\b(line[ -]?up|starting\s*(?:xi|11|eleven))\b/i.test(message) ? "lineup" : /\b(odds|bookmaker|betting prices?)\b/i.test(message) ? "odds" : /\b(table|standings|league position)\b/i.test(message) ? "standings" : /\b(scorers?|scored|goals?|corners?|cards?|events?|shots?)\b/i.test(message) ? "events" : /\b(yesterday|last night|results?|last\s+\d+)\b/i.test(message) ? "results" : /\b(fixtures?|schedule|shedule|when.*play|next.*match)\b/i.test(message) ? "fixtures" : "other";
  if (failed) return { intent, reason: "service_error" };
  if (!answer) return null;
  if (/\b(?:i (?:can(?:not|'t|’t)|couldn(?:'t|’t)|do(?:n'|n’)t have)|unable to|could not|couldn(?:'t|’t) (?:find|verify)|temporarily unavailable|no (?:lineups?|match data|fixtures?|odds|results?) (?:available|found))\b/i.test(answer)) return { intent, reason: /\b(?:but|however|although)\b/i.test(answer) ? "incomplete" : "unanswered" };
  return null;
}

export async function recordQuality(message: string, answer?: string, failed = false): Promise<void> {
  const issue = classifyQuality(message, answer, failed);
  if (!issue) return;
  await dbRun("INSERT INTO chat_quality_daily (day, intent, reason, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, intent, reason) DO UPDATE SET count = count + 1", new Date().toISOString().slice(0, 10), issue.intent, issue.reason);
}

export async function qualityReport(days = 7): Promise<Array<{ intent: QualityIntent; reason: QualityReason; count: number }>> {
  const safeDays = Math.min(90, Math.max(1, Math.floor(Number.isFinite(days) ? days : 7)));
  const since = new Date(Date.now() - (safeDays - 1) * 86_400_000).toISOString().slice(0, 10);
  return dbAll("SELECT intent, reason, SUM(count) AS count FROM chat_quality_daily WHERE day >= ? GROUP BY intent, reason ORDER BY count DESC, intent, reason", since);
}
