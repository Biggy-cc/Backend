import type { ApiFootballScore } from '../api-football/client.js';

/** Curated metadata is reviewed per file; a search result alone never establishes a licence. */
export type EditorialPhoto = { id: string; teams: readonly [string, string]; taken: string; source: string; originalUrl: string; photographer: string; licence: 'CC0 1.0'; licenceUrl: string; discovered?: boolean };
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
  const isSameDate = !photo.discovered && match.kickoffAt?.slice(0, 10) === photo.taken && normal(match.homeTeam) === normal(photo.teams[0]) && normal(match.awayTeam) === normal(photo.teams[1]);
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${photo.taken}T12:00:00Z`));
  return `${isSameDate ? 'Match photo' : `Archive photo, ${date}`}: ${photo.photographer} / Wikimedia Commons (CC0).`;
}
const cache = new Map<string, { data: Buffer; at: number }>();
const inFlight = new Map<string, Promise<Buffer>>();
const discovered = new WeakSet<EditorialPhoto>();
const searches = new Map<string, { photo?: EditorialPhoto; at: number }>();
const searchPending = new Map<string, Promise<EditorialPhoto | undefined>>();
const plain = (s: unknown) => typeof s === 'string' ? s.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() : '';
type Metadata = Record<string, { value?: string }>;
type WikiPage = { pageid?: number; index?: number; title?: string; imageinfo?: Array<{ url?: string; descriptionurl?: string; width?: number; height?: number; size?: number; mime?: string; extmetadata?: Metadata }> };

/** Search freely licensed real photos; uncertain metadata never becomes a candidate. */
export async function discoverEditorialPhoto(match: Pick<ApiFootballScore, 'homeTeam' | 'awayTeam' | 'kickoffAt'>): Promise<EditorialPhoto | undefined> {
  if (!match.kickoffAt || !Number.isFinite(Date.parse(match.kickoffAt))) return undefined;
  const teams = [match.homeTeam, match.awayTeam].map(t => t.trim());
  if (teams.some(t => t.length < 4 || t.length > 60 || !/^[\p{L}\p{N} .'-]+$/u.test(t) || /\b(?:u\d{2}|under|women|reserves)\b/i.test(t))) return undefined;
  const key = teams.map(normal).sort().join('|');
  const existing = searches.get(key);
  if (existing && Date.now() - existing.at < (existing.photo ? 6 * 60 * 60_000 : 60 * 60_000)) return existing.photo;
  const pending = searchPending.get(key);
  if (pending) return pending;
  const request = (async () => {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    const params: Record<string, string> = { action:'query', format:'json', generator:'search', gsrsearch:`"${teams[0]}" "${teams[1]}"`, gsrnamespace:'6', gsrlimit:'30', prop:'imageinfo', iiprop:'url|size|mime|extmetadata' };
    for (const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
    const response = await fetch(url, { signal: AbortSignal.timeout(6000), redirect:'error', headers:{ 'User-Agent':'BiggyFootball/1.0 (https://askbiggy.com/)' } });
    if (!response.ok) throw new Error(`Wikimedia search ${response.status}`);
    const json = await response.json() as { query?: { pages?: Record<string, WikiPage> } };
    const pages = Object.values(json.query?.pages ?? {}).sort((a,b) => (a.index ?? 999) - (b.index ?? 999));
    for (const page of pages) {
      const info = page.imageinfo?.[0], meta = info?.extmetadata;
      if (!info || !meta || info.mime !== 'image/jpeg' || !page.pageid || !info.url || !info.descriptionurl || (info.width ?? 0) < 1000 || (info.height ?? 0) < 700 || (info.size ?? 0) > 8_000_000) continue;
      if (plain(meta.LicenseShortName?.value).toUpperCase() !== 'CC0' || plain(meta.Restrictions?.value)) continue;
      const description = plain(meta.ImageDescription?.value);
      const title = plain(page.title);
      const text = `${description} ${title}`.normalize('NFKC').toLowerCase();
      if (!teams.every(team => text.includes(normal(team)))) continue;
      if (!/\b(match|game|fixture|versus|vs\.?| v |against)\b/i.test(description) || /\b(?:under[- ]?\d|u\d{2}|women|reserves|training|warm(?:ing)?[- ]?up)\b/i.test(description)) continue;
      const author = plain(meta.Artist?.value);
      const date = plain(meta.DateTimeOriginal?.value).match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
      if (!author || author.length > 65 || !date || Number.isNaN(Date.parse(`${date}T12:00:00Z`)) || Date.parse(`${date}T12:00:00Z`) > Date.now()) continue;
      const imageUrl = new URL(info.url), source = new URL(info.descriptionurl);
      if (imageUrl.protocol !== 'https:' || imageUrl.hostname !== 'upload.wikimedia.org' || !imageUrl.pathname.startsWith('/wikipedia/commons/') || source.protocol !== 'https:' || source.hostname !== 'commons.wikimedia.org') continue;
      imageUrl.search = '';
      const photo: EditorialPhoto = { id:`commons-${page.pageid}`, teams:[teams[0],teams[1]], taken:date, source:source.toString(), originalUrl:imageUrl.toString(), photographer:author, licence:'CC0 1.0', licenceUrl:'https://creativecommons.org/publicdomain/zero/1.0/', discovered:true };
      discovered.add(photo);
      return photo;
    }
    return undefined;
  })();
  searchPending.set(key, request);
  try {
    const photo = await request;
    if (searches.size >= 300) searches.delete(searches.keys().next().value!);
    searches.set(key, { photo, at: Date.now() });
    return photo;
  } finally { searchPending.delete(key); }
}
export async function fetchEditorialPhoto(photo: EditorialPhoto): Promise<Buffer> {
  if (!editorialPhotos.includes(photo) && !discovered.has(photo)) throw new Error('Photo is not in the curated library or verified search');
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
