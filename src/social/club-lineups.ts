import type { ApiFootballScore } from "../api-football/client.js";

// Explicit accounts only. Ambiguous names, youth and women's teams never inherit an account.
const ACCOUNTS: Record<string, string> = {
  "manchester city": "ManCity", "chelsea": "ChelseaFC", "arsenal": "Arsenal", "liverpool": "LFC",
  "manchester united": "ManUtd", "tottenham": "SpursOfficial", "newcastle": "NUFC", "aston villa": "AVFCOfficial",
  "real madrid": "realmadriden", "barcelona": "FCBarcelona", "bayern munich": "FCBayernEN",
};
const key = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
let token: string | undefined;
let pausedUntil = 0;

type Post = { id: string; author_id: string; text: string; created_at: string };
type User = { id: string; username: string };
export type ClubLineup = { fixtureId: number; side: number; team: string; players: string[]; url: string };

/** Accept only an explicit numbered XI in text, for the current opponent and date. */
export function extractClubLineups(matches: ApiFootballScore[], posts: Post[], users: User[], now = Date.now()): ClubLineup[] {
  const authors = new Map(users.map((u) => [u.id, u.username.toLowerCase()]));
  return posts.flatMap((post) => {
    const time = Date.parse(post.created_at);
    if (!/^\d+$/.test(post.id) || !Number.isFinite(time) || time > now + 60_000 || now - time > 3 * 60 * 60_000) return [];
    if (!/\b(?:starting\s*(?:xi|11|eleven)|line[ -]?up|team news)\b/i.test(post.text) || /\b(?:predicted|prediction|probable|throwback|last time|yesterday|women|u18|u21)\b/i.test(post.text)) return [];
    const lines = post.text.split(/\r?\n/).map((s) => s.trim());
    const players = lines.flatMap((line) => {
      const m = line.match(/^(?:\d{1,2}[.)]|\d{1,2}\s*[-–])\s*([\p{L}][\p{L}\p{M}'’ .-]{1,39})\s*$/u);
      return m ? [m[1].trim()] : [];
    });
    if (players.length !== 11 || new Set(players.map(key)).size !== 11) return [];
    return matches.flatMap((match) => [match.homeTeam, match.awayTeam].flatMap((team, side) => {
      const handle = ACCOUNTS[key(team)];
      const opponent = side ? match.homeTeam : match.awayTeam;
      const kickoff = Date.parse(match.kickoffAt ?? "");
      const opponentKey = key(opponent);
      if (!handle || authors.get(post.author_id) !== handle.toLowerCase() || opponentKey.length < 4 || !key(post.text).includes(opponentKey) || !Number.isFinite(kickoff) || time < kickoff - 3 * 60 * 60_000 || time > kickoff + 20 * 60_000) return [];
      return [{ fixtureId: match.fixtureId, side, team, players, url: `https://x.com/${handle}/status/${post.id}` }];
    }));
  });
}

export async function fetchClubLineups(matches: ApiFootballScore[]): Promise<ClubLineup[]> {
  if (!matches.length || Date.now() < pausedUntil) return [];
  const handles = [...new Set(matches.flatMap((m) => [ACCOUNTS[key(m.homeTeam)], ACCOUNTS[key(m.awayTeam)]]).filter(Boolean))];
  const apiKey = process.env.X_API_KEY?.trim(), secret = process.env.X_API_SECRET?.trim();
  if (!handles.length || !apiKey || !secret) return [];
  try {
    if (!token) {
      const response = await fetch("https://api.x.com/oauth2/token", { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(apiKey)}:${encodeURIComponent(secret)}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: "grant_type=client_credentials", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`authentication ${response.status}`);
      token = ((await response.json()) as { access_token?: string }).access_token;
      if (!token) throw new Error("authentication returned no token");
    }
    const url = new URL("https://api.x.com/2/tweets/search/recent");
    url.searchParams.set("query", `(${handles.map((h) => `from:${h}`).join(" OR ")}) (lineup OR \"line up\" OR \"starting XI\" OR \"team news\") -is:retweet`);
    url.searchParams.set("max_results", "10");
    url.searchParams.set("tweet.fields", "author_id,created_at");
    url.searchParams.set("expansions", "author_id");
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) { if (response.status === 401) token = undefined; throw new Error(`search ${response.status}`); }
    const data = await response.json() as { data?: Post[]; includes?: { users?: User[] } };
    return extractClubLineups(matches, data.data ?? [], data.includes?.users ?? []);
  } catch (error) {
    pausedUntil = Date.now() + 60 * 60_000;
    console.warn("[social] X lineup search unavailable; using football provider:", error instanceof Error ? error.message : "unknown error");
    return [];
  }
}
