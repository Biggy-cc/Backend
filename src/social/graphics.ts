import { Resvg } from "@resvg/resvg-js";
import { type ApiFootballScore, type fetchApiFootballFixtureEvents } from "../api-football/client.js";
import { BIGGY_MARK } from "./brand-mark.js";
import { resolve } from "node:path";

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (value: string, n: number) => value.length > n ? `${value.slice(0, n - 1)}…` : value;

// Only fetch the football provider's image CDN, never arbitrary URLs from a feed.
async function logo(url?: string): Promise<string | null> {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "media.api-sports.io" || !/^\/football\/teams\/\d+\.png$/.test(parsed.pathname)) return null;
    const response = await fetch(parsed, { signal: AbortSignal.timeout(2500), redirect: "error" });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 512_000) return null;
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch { return null; }
}

type MatchEvent = Awaited<ReturnType<typeof fetchApiFootballFixtureEvents>>[number];
/** A team sheet using the same green, cream and Archivo Narrow system as Biggy. */
export async function renderLineupGraphic(match: ApiFootballScore, team: string, players: string[]): Promise<Buffer> {
  if (players.length !== 11) throw new Error("A lineup graphic requires eleven players");
  const [home, away] = await Promise.all([logo(match.homeLogo), logo(match.awayLogo)]);
  const badge = (data: string | null, x: number) => data ? `<image href="${data}" x="${x}" y="82" width="85" height="85" preserveAspectRatio="xMidYMid meet"/>` : "";
  const rows = players.map((name, i) => `<text x="92" y="${390 + i * 64}" font-family="Archivo Narrow" font-weight="700" font-size="49" fill="#092b20">${escape(short(name.toUpperCase(), 30))}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200" font-family="Inter"><rect width="1200" height="1200" fill="#f7f2e3"/><g fill="none" stroke="#174e38" opacity=".1" stroke-width="2"><circle cx="1100" cy="1010" r="310"/><circle cx="1100" cy="1010" r="145"/><path d="M790 1010h410 M1100 700v500"/></g><rect width="1200" height="236" fill="#0a2b20"/><image href="${BIGGY_MARK}" x="66" y="58" width="58" height="58"/><text x="137" y="100" font-family="Archivo Narrow" font-weight="700" font-size="40" fill="#ffd700">Biggy</text><text x="68" y="188" font-family="Archivo Narrow" font-style="italic" font-weight="700" font-size="64" fill="#ffd700">STARTING XI</text>${badge(home, 966)}${badge(away, 1085)}<text x="92" y="298" font-size="18" font-weight="700" letter-spacing="2" fill="#416455">${escape(short((match.competition ?? "FOOTBALL").toUpperCase(), 48))}</text><text x="92" y="341" font-family="Archivo Narrow" font-weight="700" font-size="32" fill="#315745">${escape(short(team.toUpperCase(), 35))}</text>${rows}<text x="1135" y="1140" text-anchor="end" font-size="17" font-weight="700" letter-spacing="1" fill="#315745">ASKBIGGY.COM</text></svg>`;
  return new Resvg(svg, { font: { fontFiles: [resolve(process.cwd(), "assets/fonts/Inter.ttf"), resolve(process.cwd(), "assets/fonts/ArchivoNarrow-Bold.ttf"), resolve(process.cwd(), "assets/fonts/ArchivoNarrow-BoldItalic.ttf")], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
}
export function graphicGoals(match: ApiFootballScore, events: MatchEvent[]): Array<{ scorer: string; team?: string; assist?: string }> {
  if (!match.scoreAvailable) return [];
  const goals = events.filter((event) => event.type?.toLowerCase() === "goal" && !/missed|disallow|cancel|shootout/i.test(`${event.detail ?? ""} ${event.comments ?? ""}`));
  // Avoid attributing a delayed or partial event list to the current score.
  if (goals.length !== match.home + match.away) return [];
  return goals.map((event) => {
    const ownGoal = /own goal/i.test(event.detail ?? "");
    const minute = event.time?.elapsed != null ? ` ${event.time.elapsed}${event.time.extra ? `+${event.time.extra}` : ""}′` : "";
    const scorer = `${event.player?.name || "Scorer not supplied"}${minute}${ownGoal ? " (own goal)" : /penalty/i.test(event.detail ?? "") ? " (pen)" : ""}`;
    return { scorer, ...(event.team?.name ? { team: event.team.name } : {}), ...(!ownGoal && event.assist?.name ? { assist: event.assist.name } : {}) };
  });
}

export async function renderMatchGraphic(match: ApiFootballScore, kind: "score" | "preview", detail?: string, events: MatchEvent[] = [], photo?: Buffer, sourceCredit?: string, playerPhoto?: Buffer): Promise<Buffer> {
  // A full-time report covers the whole match. Small player portraits and
  // generic archive images do not meet the editorial standard for that post.
  if (kind === "score" && match.finished) { photo = undefined; playerPhoto = undefined; }
  const [home, away] = await Promise.all([logo(match.homeLogo), logo(match.awayLogo)]);
  const badge = (data: string | null, x: number, name: string) => data
    ? `<image x="${x - 68}" y="325" width="136" height="136" href="${data}" preserveAspectRatio="xMidYMid meet"/>`
    : `<circle cx="${x}" cy="393" r="58" fill="#1f3a30"/><text x="${x}" y="411" text-anchor="middle" fill="#ffd700" font-size="48" font-weight="700">${escape(name.trim().slice(0, 1).toUpperCase())}</text>`;
  const status = kind === "preview" ? "MATCH PREVIEW" : match.finished ? "FULL TIME" : match.status.toUpperCase() === "HT" ? "HALF TIME" : match.elapsed != null ? `LIVE · ${match.elapsed}′` : "LIVE";
  const middle = kind === "score" && match.scoreAvailable ? `${match.home}  –  ${match.away}` : "VS";
  const clean = (name: string) => name.normalize("NFKC").trim().toLowerCase();
  const goals = kind === "score" ? graphicGoals(match, events) : [];
  const sideGoals = (team: string, opponent: string) => goals.filter((g) => {
    if (!g.team) return false;
    return /\(own goal\)/.test(g.scorer) ? clean(g.team) === clean(opponent) : clean(g.team) === clean(team);
  });
  const lines = (side: ReturnType<typeof graphicGoals>, x: number) => side.slice(0, 6).map((g, index) => {
    const assist = g.assist ? ` · assist: ${g.assist}` : "";
    return `<text x="${x}" y="${680 + index * 36}" text-anchor="middle" font-size="20" fill="#fff6df">${escape(short(g.scorer + assist, 42))}</text>`;
  }).join("");
  const caption = detail ? short(detail.replace(/\s+/g, " "), 95) : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200" font-family="Inter">
  <defs><linearGradient id="pitch" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#173f30"/><stop offset="1" stop-color="#061813"/></linearGradient><linearGradient id="photoShade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#061813" stop-opacity=".4"/><stop offset=".48" stop-color="#061813" stop-opacity=".53"/><stop offset="1" stop-color="#061813" stop-opacity=".98"/></linearGradient><pattern id="grain" width="19" height="19" patternUnits="userSpaceOnUse"><circle cx="2" cy="4" r=".4" fill="#fff6df"/><circle cx="11" cy="15" r=".5" fill="#05170f"/><circle cx="17" cy="6" r=".4" fill="#fff6df"/></pattern></defs>
  <rect width="1200" height="1200" fill="url(#pitch)"/>
  ${photo ? `<image href="data:image/jpeg;base64,${photo.toString('base64')}" width="1200" height="1200" preserveAspectRatio="xMidYMid slice"/><rect width="1200" height="1200" fill="#124330" opacity=".22"/><rect width="1200" height="1200" fill="url(#grain)" opacity=".25"/><rect width="1200" height="1200" fill="url(#photoShade)"/>` : ''}
  ${playerPhoto ? `<image x="450" y="730" width="300" height="300" href="data:image/png;base64,${playerPhoto.toString("base64")}" preserveAspectRatio="xMidYMid meet"/>` : ""}
  <g fill="none" stroke="#9abda7" stroke-width="2" opacity=".12"><circle cx="600" cy="1150" r="190"/><circle cx="600" cy="1150" r="85"/><path d="M410 1150 H790 M600 960 V1200"/></g>
  <image x="55" y="46" width="54" height="54" href="${BIGGY_MARK}"/><text x="120" y="86" font-family="Archivo Narrow" font-size="38" font-weight="700" letter-spacing="-.77" fill="#ffd700">Biggy</text>
  <text x="1145" y="80" text-anchor="end" font-size="17" font-weight="700" letter-spacing="2" fill="#c4d6c9">${escape(short(match.competition ?? "Football", 45).toUpperCase())}</text>
  <text x="600" y="238" text-anchor="middle" font-family="Archivo Narrow" font-style="italic" font-size="56" font-weight="700" fill="#ffd700">${escape(status)}</text>
  ${badge(home, 250, match.homeTeam)}${badge(away, 950, match.awayTeam)}
  <text x="600" y="432" text-anchor="middle" font-family="Archivo Narrow" font-size="150" font-weight="700" fill="#fff6df">${escape(middle)}</text>
  <text x="250" y="520" text-anchor="middle" font-size="26" font-weight="700" fill="#fff6df">${escape(short(match.homeTeam, 22))}</text>
  <text x="950" y="520" text-anchor="middle" font-size="26" font-weight="700" fill="#fff6df">${escape(short(match.awayTeam, 22))}</text>
  ${lines(sideGoals(match.homeTeam, match.awayTeam), 250)}${lines(sideGoals(match.awayTeam, match.homeTeam), 950)}
  ${caption ? `<text x="600" y="880" text-anchor="middle" font-size="20" fill="#d5e0d6">${escape(caption)}</text>` : ""}
  ${playerPhoto && sourceCredit ? `<text x="55" y="1140" font-size="17" fill="#d5e0d6" opacity=".8">${escape(short(sourceCredit, 60))}</text>` : ""}
  <text x="1145" y="1140" text-anchor="end" font-size="18" font-weight="700" letter-spacing="1" fill="#ffd700">ASKBIGGY.COM</text></svg>`;
  return new Resvg(svg, { font: { fontFiles: [resolve(process.cwd(), "assets/fonts/Inter.ttf"), resolve(process.cwd(), "assets/fonts/ArchivoNarrow-Bold.ttf"), resolve(process.cwd(), "assets/fonts/ArchivoNarrow-BoldItalic.ttf")], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
}

/** A single page of a competition results roundup; the caller splits long lists. */
export async function renderResultsGraphic(competition: string, date: string, matches: ApiFootballScore[], page: number, pages: number): Promise<Buffer> {
  const height = 290 + matches.length * 106;
  const logos = await Promise.all(matches.map(async (match) => Promise.all([logo(match.homeLogo), logo(match.awayLogo)])));
  const rows = matches.map((match, index) => {
    const y = 176 + index * 106;
    const [home, away] = logos[index];
    const homeBadge = home ? `<image href="${home}" x="103" y="${y + 22}" width="46" height="46" preserveAspectRatio="xMidYMid meet"/>` : "";
    const awayBadge = away ? `<image href="${away}" x="1051" y="${y + 22}" width="46" height="46" preserveAspectRatio="xMidYMid meet"/>` : "";
    const status = match.status.toUpperCase() === "PEN" ? "PENS" : match.status.toUpperCase() === "AET" ? "AET" : "FT";
    return `<rect x="72" y="${y}" width="1056" height="92" rx="14" fill="#15352a"/>${homeBadge}${awayBadge}<text x="${home ? 165 : 103}" y="${y + 56}" font-size="24" font-weight="700" fill="#fff6df">${escape(short(match.homeTeam, 23))}</text><text x="600" y="${y + 58}" text-anchor="middle" font-size="34" font-weight="700" fill="#ffd700">${match.home} – ${match.away}</text><text x="${away ? 1035 : 1097}" y="${y + 56}" text-anchor="end" font-size="24" font-weight="700" fill="#fff6df">${escape(short(match.awayTeam, 23))}</text><text x="600" y="${y + 82}" text-anchor="middle" font-size="13" fill="#a8bdb2">${status}</text>`;
  }).join("");
  const part = pages > 1 ? ` · ${page}/${pages}` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${height}" viewBox="0 0 1200 ${height}" font-family="Inter"><rect width="1200" height="${height}" fill="#071e18"/><rect x="22" y="22" width="1156" height="${height - 44}" rx="28" fill="#102a21" stroke="#345144" stroke-width="2"/><image x="55" y="48" width="48" height="48" href="${BIGGY_MARK}"/><text x="110" y="85" font-size="28" font-weight="700" fill="#ffd700">BIGGY</text><text x="1120" y="82" text-anchor="end" font-size="18" fill="#a8bdb2">${escape(date)} UTC${part}</text><text x="72" y="145" font-size="31" font-weight="700" fill="#fff6df">${escape(short(competition, 55))} · RESULTS</text>${rows}<text x="600" y="${height - 48}" text-anchor="middle" font-size="19" font-weight="700" letter-spacing="2" fill="#ffd700">ASKBIGGY.COM</text></svg>`;
  return new Resvg(svg, { font: { fontFiles: [resolve(process.cwd(), "assets/fonts/Inter.ttf")], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
}
