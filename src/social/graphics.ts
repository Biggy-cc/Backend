import { Resvg } from "@resvg/resvg-js";
import type { ApiFootballScore } from "../api-football/client.js";
import { BIGGY_MARK } from "./brand-mark.js";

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

export async function renderMatchGraphic(match: ApiFootballScore, kind: "score" | "preview", detail?: string): Promise<Buffer> {
  const [home, away] = await Promise.all([logo(match.homeLogo), logo(match.awayLogo)]);
  const badge = (data: string | null, x: number, name: string) => data
    ? `<image x="${x}" y="180" width="130" height="130" href="${data}" preserveAspectRatio="xMidYMid meet"/>`
    : `<circle cx="${x + 65}" cy="245" r="58" fill="#1f3a30"/><text x="${x + 65}" y="263" text-anchor="middle" fill="#ffd700" font-size="48" font-weight="700">${escape(name.trim().slice(0, 1).toUpperCase())}</text>`;
  const status = kind === "preview" ? "MATCH PREVIEW" : match.finished ? "FULL TIME" : match.status.toUpperCase() === "HT" ? "HALF TIME" : match.elapsed != null ? `LIVE · ${match.elapsed}′` : "LIVE";
  const middle = kind === "score" && match.scoreAvailable ? `${match.home}  –  ${match.away}` : "VS";
  const caption = detail ? short(detail.replace(/\s+/g, " "), 95) : kind === "preview" ? "TEAM NEWS & MATCH BUILD-UP" : "LIVE MATCH COVERAGE";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
  <rect width="1200" height="675" fill="#071e18"/><rect x="22" y="22" width="1156" height="631" rx="28" fill="#102a21" stroke="#345144" stroke-width="2"/>
  <defs><clipPath id="card"><rect x="23" y="23" width="1154" height="629" rx="27"/></clipPath></defs>
  <g clip-path="url(#card)" fill="none" stroke="#83ad91" stroke-width="2" opacity=".14">
    <rect x="-160" y="165" width="1520" height="390" rx="8"/><line x1="600" y1="165" x2="600" y2="555"/>
    <circle cx="600" cy="360" r="145"/><rect x="-30" y="245" width="170" height="230"/><rect x="1060" y="245" width="170" height="230"/>
  </g>
  <g stroke="#ffd700" stroke-width="3" opacity=".48"><path d="M75 127h45 M1080 127h45"/><path d="M75 133h24 M1101 133h24"/></g>
  <image x="55" y="48" width="48" height="48" href="${BIGGY_MARK}"/><text x="110" y="85" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#ffd700">BIGGY</text><text x="1120" y="85" text-anchor="end" font-family="Arial, sans-serif" font-size="18" font-weight="700" fill="#a8bdb2">YOUR FOOTBALL BRAIN</text>
  <text x="600" y="145" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="3" fill="#ffd700">${escape(short(status, 30))}</text>
  ${badge(home, 204, match.homeTeam)}${badge(away, 866, match.awayTeam)}
  <text x="600" y="274" text-anchor="middle" font-family="Arial, sans-serif" font-size="82" font-weight="700" fill="#fff6df">${escape(middle)}</text>
  <text x="269" y="370" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#fff6df">${escape(short(match.homeTeam, 22))}</text>
  <text x="931" y="370" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#fff6df">${escape(short(match.awayTeam, 22))}</text>
  <line x1="75" x2="1125" y1="435" y2="435" stroke="#345144"/><text x="600" y="493" text-anchor="middle" font-family="Arial, sans-serif" font-size="23" fill="#eae2cf">${escape(short(match.competition ?? "Football", 60))}</text>
  <text x="600" y="548" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" fill="#a8bdb2">${escape(caption)}</text><text x="600" y="615" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="2" fill="#ffd700">ASKBIGGY.COM</text></svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: true } }).render().asPng();
}
