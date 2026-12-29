/** Player IDs come from fixture events, not from user-supplied URLs. */
export function scorerId(events: Array<{ type?: string; detail?: string; comments?: string | null; player?: { id?: number | null } }>): number | undefined {
  return events.find(e => e.type?.toLowerCase() === 'goal' && !/missed|disallow|cancel|own goal|shootout/i.test(`${e.detail ?? ''} ${e.comments ?? ''}`) && Number.isSafeInteger(e.player?.id) && (e.player?.id ?? 0) > 0)?.player?.id ?? undefined;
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
