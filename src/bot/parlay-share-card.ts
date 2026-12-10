import { Resvg } from "@resvg/resvg-js";
import type { ProposedParlay } from "../chat/assistant.js";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const shorten = (text: string, length: number) => text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** A forwardable snapshot. Prices are reference prices at approval, never live quotes. */
export async function renderParlayShareCard(parlay: ProposedParlay): Promise<Buffer> {
  const legs = parlay.legs.slice(0, 8);
  const loadLogo = async (url?: string): Promise<string | null> => {
    if (!url || !/^https:\/\/media\.api-sports\.io\/football\/teams\/\d+\.png$/.test(url)) return null;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
      if (!response.ok || !response.headers.get("content-type")?.includes("image/png")) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length <= 200_000 ? `data:image/png;base64,${bytes.toString("base64")}` : null;
    } catch { return null; }
  };
  const logos = await Promise.all(legs.map((leg) => Promise.all([loadLogo(leg.homeLogo), loadLogo(leg.awayLogo)])));
  const complete = legs.length === parlay.legs.length && legs.length > 0 && legs.every((leg) => Number.isFinite(leg.odds?.price) && leg.odds!.price > 1);
  const unique = new Set(legs.map((leg) => `${leg.home.toLowerCase()}|${leg.away.toLowerCase()}`)).size === legs.length;
  const total = complete && unique ? legs.reduce((product, leg) => product * leg.odds!.price, 1).toFixed(2) : "—";
  const height = 330 + legs.length * 104;
  const rows = legs.map((leg, index) => {
    const y = 206 + index * 104;
    const [home, away] = logos[index];
    const crests = `${home ? `<image href="${home}" x="68" y="${y + 9}" width="25" height="25"/>` : ""}${away ? `<image href="${away}" x="99" y="${y + 9}" width="25" height="25"/>` : ""}`;
    return `<rect x="46" y="${y}" width="708" height="88" rx="13" fill="#173a30"/>${crests}<text x="${home || away ? 138 : 68}" y="${y + 30}" fill="#b9cbc2" font-size="19">${escape(shorten(`${leg.home} vs ${leg.away}`, home || away ? 45 : 52))}</text><text x="68" y="${y + 62}" fill="#fff8df" font-size="23" font-weight="700">${escape(shorten(leg.selection, 46))}</text><text x="726" y="${y + 62}" text-anchor="end" fill="#ffd700" font-size="24" font-weight="700">${leg.odds?.price && Number.isFinite(leg.odds.price) ? leg.odds.price.toFixed(2) : "—"}</text>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}"><rect width="800" height="${height}" rx="28" fill="#0a211b"/><rect x="22" y="22" width="756" height="${height - 44}" rx="22" fill="none" stroke="#344b3b"/><g font-family="Arial, sans-serif"><text x="48" y="67" fill="#ffd700" font-size="24" font-weight="700">●  BIGGY</text><text x="48" y="120" fill="#fff8df" font-size="34" font-weight="700">${escape(shorten(parlay.title, 38))}</text><text x="48" y="155" fill="#90a99c" font-size="20">${escape(parlay.risk.replace("_", " ").toUpperCase())} · ${legs.length} SELECTIONS</text>${rows}<text x="50" y="${height - 70}" fill="#a5b8ae" font-size="19">REFERENCE COMBINED ODDS</text><text x="748" y="${height - 65}" text-anchor="end" fill="#ffd700" font-size="38" font-weight="700">${total}</text><text x="50" y="${height - 40}" fill="#8ba197" font-size="15">Prices at approval · May vary by sportsbook · biggy.cc</text></g></svg>`;
  return Buffer.from(new Resvg(svg, { fitTo: { mode: "width", value: 800 } }).render().asPng());
}
