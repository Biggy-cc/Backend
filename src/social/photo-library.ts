import type { ApiFootballScore } from '../api-football/client.js';

/** Curated metadata is reviewed per file; a search result alone never establishes a licence. */
export type EditorialPhoto = { id: string; teams: readonly [string, string]; taken: string; source: string; originalUrl: string; photographer: string; licence: 'CC0 1.0'; licenceUrl: string };
export const editorialPhotos: readonly EditorialPhoto[] = [{
  id: 'fulham-liverpool-2026-01-04', teams: ['Fulham', 'Liverpool'], taken: '2026-01-04',
  source: 'https://commons.wikimedia.org/wiki/File:Virgil_van_Dijk,_Curtis_Jones_and_Harry_Wilson_04012026_(1).jpg',
  originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/76/Virgil_van_Dijk%2C_Curtis_Jones_and_Harry_Wilson_04012026_%281%29.jpg',
  photographer: 'Timmy96', licence: 'CC0 1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
}, {
  id: 'lens-arsenal-2023-10-03', teams: ['Lens', 'Arsenal'], taken: '2023-10-03',
  source: 'https://commons.wikimedia.org/wiki/File:RC_Lens_-_Arsenal_FC_(03-10-2023)_25.jpg',
  originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/d1/RC_Lens_-_Arsenal_FC_%2803-10-2023%29_25.jpg',
  photographer: 'Supporterhéninois', licence: 'CC0 1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
}];
const normal = (s: string) => s.normalize('NFKC').trim().toLowerCase();
/** Both club names must match; never use a team or player image for unrelated fixtures. */
export function findEditorialPhoto(match: Pick<ApiFootballScore, 'homeTeam' | 'awayTeam' | 'kickoffAt'>): EditorialPhoto | undefined {
  if (!match.kickoffAt || !Number.isFinite(Date.parse(match.kickoffAt))) return undefined;
  const teams = [normal(match.homeTeam), normal(match.awayTeam)].sort();
  return editorialPhotos.find(p => p.teams.map(normal).sort().every((team, i) => team === teams[i]));
}
export function photoCaption(photo: EditorialPhoto, match: Pick<ApiFootballScore, 'kickoffAt' | 'homeTeam' | 'awayTeam'>): string {
  const isSameDate = match.kickoffAt?.slice(0, 10) === photo.taken && normal(match.homeTeam) === normal(photo.teams[0]) && normal(match.awayTeam) === normal(photo.teams[1]);
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${photo.taken}T12:00:00Z`));
  return `${isSameDate ? 'Match photo' : `Archive photo, ${date}`}: ${photo.photographer} / Wikimedia Commons (CC0).`;
}
const cache = new Map<string, { data: Buffer; at: number }>();
const inFlight = new Map<string, Promise<Buffer>>();
export async function fetchEditorialPhoto(photo: EditorialPhoto): Promise<Buffer> {
  if (!editorialPhotos.includes(photo)) throw new Error('Photo is not in the curated library');
  const url = new URL(photo.originalUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'upload.wikimedia.org' || !url.pathname.startsWith('/wikipedia/commons/')) throw new Error('Untrusted photo URL');
  const cached = cache.get(photo.id);
  if (cached && Date.now() - cached.at < 6 * 60 * 60_000) return cached.data;
  const pending = inFlight.get(photo.id);
  if (pending) return pending;
  const request = (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'error', headers: { 'User-Agent': 'BiggyFootball/1.0 (https://askbiggy.com/)' } });
    const length = Number(response.headers.get('content-length'));
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('image/jpeg') || length > 8_000_000) throw new Error('Photo unavailable');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length < 3 || data.length > 8_000_000 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new Error('Invalid photo');
    cache.set(photo.id, { data, at: Date.now() });
    return data;
  })();
  inFlight.set(photo.id, request);
  try { return await request; } finally { inFlight.delete(photo.id); }
}
