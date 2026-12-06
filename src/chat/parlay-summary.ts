/** Keep model-written analysis separate from the verified price and fixture clock. */
export function sanitizeParlaySummary(summary: string): string {
  const sentences = summary.trim().split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  return sentences
    .map((sentence) => sentence.replace(/\s*\(\d+\.\d{2,}\)/g, ""))
    .filter((sentence) => !/\b(?:odds|price|prices|priced|decimal|combined|payout|kick[ -]?offs?|kick[ -]?off|kick[ -]?ed off|starting time|start(?:s|ed)? at|already (?:started|underway|begun)|have (?:started|begun|passed)|has (?:started|begun|passed)|\d+\.\d{2,})\b/i.test(sentence))
    .join(" ")
    .trim();
}
