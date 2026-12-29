/** Player IDs come from fixture events, not from user-supplied URLs. */
export function scorerId(events: Array<{ type?: string; detail?: string; comments?: string | null; player?: { id?: number | null }; time?: { elapsed?: number | null; extra?: number | null } }>, latest = false): number | undefined {
  const sorted = latest ? [...events].sort((a, b) => ((b.time?.elapsed ?? 0) * 100 + (b.time?.extra ?? 0)) - ((a.time?.elapsed ?? 0) * 100 + (a.time?.extra ?? 0))) : events;
  const goals = sorted.filter(e => e.type?.toLowerCase() === 'goal' && !/missed|disallow|cancel|shootout/i.test(`${e.detail ?? ''} ${e.comments ?? ''}`));
  const goal = latest ? goals[0] : goals.find(e => !/own goal/i.test(e.detail ?? '') && Number.isSafeInteger(e.player?.id) && (e.player?.id ?? 0) > 0);
  return goal && !/own goal/i.test(goal.detail ?? '') && Number.isSafeInteger(goal.player?.id) && (goal.player?.id ?? 0) > 0 ? goal.player!.id! : undefined;
}
export async function fetchPlayerPhoto(id: number): Promise<Buffer | undefined> {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  try {
    const response = await fetch(`https://media.api-sports.io/football/players/${id}.png`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    const size = Number(response.headers.get('content-length'));
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('image/png') || size > 1_000_000) return undefined;
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length < 8 || data.length > 1_000_000 || data.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') return undefined;
    return data;
  } catch { return undefined; }
}
