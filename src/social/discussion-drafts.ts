import type { ApiFootballScore } from '../api-football/client.js';
import { isFeaturedMatch } from './live-updates.js';

/** Internal suggestions only. A person chooses a relevant conversation and writes the final reply. */
export function discussionDrafts(matches: ApiFootballScore[], limit = 5): Array<{ fixtureId: number; draft: string }> {
  return matches.filter(isFeaturedMatch).flatMap((match) => {
    if (!match.scoreAvailable || !['FT', 'AET', 'PEN'].includes(match.status.toUpperCase())) return [];
    const score = `${match.homeTeam} ${match.home}–${match.away} ${match.awayTeam}`;
    const prompt = match.home === match.away
      ? `${score}. Which side will be happier with that result?`
      : `${score}. What made the difference for ${match.home > match.away ? match.homeTeam : match.awayTeam}?`;
    return prompt.length <= 280 ? [{ fixtureId: match.fixtureId, draft: prompt }] : [];
  }).slice(0, Math.max(0, limit));
}
