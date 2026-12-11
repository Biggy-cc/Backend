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

export async function renderMatchGraphic(match: ApiFootballScore, kind: "score" | "preview", detail?: string, events: MatchEvent[] = []): Promise<Buffer> {
  const [home, away] = await Promise.all([logo(match.homeLogo), logo(match.awayLogo)]);
  const badge = (data: string | null, x: number, name: string) => data
    ? `<image x="${x}" y="180" width="130" height="130" href="${data}" preserveAspectRatio="xMidYMid meet"/>`
    : `<circle cx="${x + 65}" cy="245" r="58" fill="#1f3a30"/><text x="${x + 65}" y="263" text-anchor="middle" fill="#ffd700" font-size="48" font-weight="700">${escape(name.trim().slice(0, 1).toUpperCase())}</text>`;
  const status = kind === "preview" ? "MATCH PREVIEW" : match.finished ? "FULL TIME" : match.status.toUpperCase() === "HT" ? "HALF TIME" : match.elapsed != null ? `LIVE · ${match.elapsed}′` : "LIVE";
  const middle = kind === "score" && match.scoreAvailable ? `${match.home}  –  ${match.away}` : "VS";
  const caption = detail ? short(detail.replace(/\s+/g, " "), 95) : "";
  const goals = kind === "score" ? graphicGoals(match, events) : [];
  const goalRows = Math.ceil(goals.length / 2);
  const extraHeight = goals.length ? 48 + goalRows * 64 : 0;
  const height = 610 + extraHeight + (caption ? 40 : 0);
  const goalMarkup = goals.length ? `<text x="600" y="442" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700" letter-spacing="2" fill="#ffd700">GOALS &amp; ASSISTS</text>${goals.map((goal, index) => {
    const x = index % 2 === 0 ? 340 : 860;
    const y = 480 + Math.floor(index / 2) * 64;
    const subline = [goal.team, goal.assist ? `Assist: ${goal.assist}` : null].filter(Boolean).join(" · ");
    return `<text x="${x}" y="${y}" text-anchor="middle" font-family="Arial, sans-serif" font-size="21" font-weight="700" fill="#fff6df">${escape(short(goal.scorer, 34))}</text>${subline ? `<text x="${x}" y="${y + 23}" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#a8bdb2">${escape(short(subline, 55))}</text>` : ""}`;
  }).join("")}` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${height}" viewBox="0 0 1200 ${height}">
  <rect width="1200" height="${height}" fill="#071e18"/><rect x="22" y="22" width="1156" height="${height - 44}" rx="28" fill="#102a21" stroke="#345144" stroke-width="2"/>
  <defs><clipPath id="card"><rect x="23" y="23" width="1154" height="${height - 46}" rx="27"/></clipPath></defs>
  <g clip-path="url(#card)" fill="none" stroke="#83ad91" stroke-width="2" opacity=".12">
    <path d="M600 50 V440 M-160 130 H140 V360 H-160 M1360 130 H1060 V360 H1360"/>
    <circle cx="600" cy="245" r="145"/>
  </g>
  <image x="55" y="48" width="48" height="48" href="${BIGGY_MARK}"/><text x="110" y="85" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#ffd700">BIGGY</text>
  <text x="600" y="145" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="3" fill="#ffd700">${escape(short(status, 30))}</text>
  ${badge(home, 204, match.homeTeam)}${badge(away, 866, match.awayTeam)}
  <text x="600" y="274" text-anchor="middle" font-family="Arial, sans-serif" font-size="82" font-weight="700" fill="#fff6df">${escape(middle)}</text>
  <text x="269" y="370" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#fff6df">${escape(short(match.homeTeam, 22))}</text>
  <text x="931" y="370" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#fff6df">${escape(short(match.awayTeam, 22))}</text>
  ${goalMarkup}
  <text x="600" y="${493 + extraHeight}" text-anchor="middle" font-family="Arial, sans-serif" font-size="23" fill="#eae2cf">${escape(short(match.competition ?? "Football", 60))}</text>
  ${caption ? `<text x="600" y="${533 + extraHeight}" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" fill="#a8bdb2">${escape(caption)}</text>` : ""}<text x="600" y="${548 + extraHeight + (caption ? 40 : 0)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="2" fill="#ffd700">ASKBIGGY.COM</text></svg>`;
  return new Resvg(svg.replaceAll("Arial, sans-serif", "Inter"), { font: { fontFiles: [resolve(process.cwd(), "assets/fonts/Inter.ttf")], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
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
