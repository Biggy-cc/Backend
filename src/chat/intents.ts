/** Distinguish a target accumulator price from a request for one match's odds. */
export function targetParlayOdds(message: string): number | null {
  const value = message.match(/\b(\d+(?:\.\d+)?)\s*(?:odds|ods)\b/i)?.[1]
    ?? message.match(/\b(?:odds|ods)\s+(?:of\s+)?(\d+(?:\.\d+)?)\b/i)?.[1];
  if (!value || /\b(?:vs\.?|versus|this match|this game)\b/i.test(message)) return null;
  const target = Number(value);
  return Number.isFinite(target) && target >= 1.1 && target <= 1000 ? target : null;
}

export function isParlayRequest(message: string, history: Array<{ role: "user" | "assistant"; content: string }>): boolean {
  const task = /\b(?:parlays?|parleys?|parly|accumulators?|accas?)\b/i;
  const buildRisky = /\b(?:build|make|create|give|suggest|find|want|need)\b/i.test(message) && /\b(?:go\s*big|high[ -]?risk|big odds)\b/i.test(message);
  const followUp = /^(?:yes|yeah|yep|ok(?:ay)?|go ahead|do it|safe|balanced|go\s*big|high[ -]?risk)(?:\s+(?:odds|one|please|option))?[.! ]*$/i.test(message.trim());
  return task.test(message) || targetParlayOdds(message) !== null || buildRisky ||
    (followUp && history.slice(-6).some((item) => task.test(item.content) || targetParlayOdds(item.content) !== null || /\b(?:go\s*big|high[ -]?risk|big odds)\b/i.test(item.content)));
}
/** Recognize explicit match-stat requests and natural follow-ups about the play. */
export function isMatchStatisticsRequest(message: string): boolean {
  return /\b(?:stats?|statistics|player\s+ratings?|corners?|corner\s*kicks?|possession|shots?|fouls?|offsides?|passes|passing|pass\s+accuracy|saves?|yellow\s+cards?|red\s+cards?|who(?:'s| is) (?:dominating|creating (?:more )?chances)|which (?:team|side) (?:is |has been )?(?:dominating|creating (?:more )?chances))\b/i.test(message);
}

