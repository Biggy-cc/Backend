/** Read-only Polymarket football market discovery; never used as bookmaker odds. */
type Market = { question?: unknown; outcomes?: unknown; outcomePrices?: unknown; active?: unknown; closed?: unknown; acceptingOrders?: unknown; updatedAt?: unknown };
type Event = { title?: unknown; slug?: unknown; closed?: unknown; tags?: Array<{ slug?: unknown }>; markets?: Market[] };
type Search = { events?: Event[] };
const cache = new Map<string, { expires: number; value: MarketResult }>();
const pending = new Map<string, Promise<MarketResult>>();
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const matchesName = (title: string, name: string) => {
  const normalized = normalize(name).replace(/\b(fc|afc|cf|sc)\b/g, "").replace(/\s+/g, " ").trim();
  const text = ` ${normalize(title)} `;
  return normalized.length >= 3 && text.includes(` ${normalized} `);
};
function values(value: unknown): unknown[] {
  try { const parsed = typeof value === "string" ? JSON.parse(value) : value; return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}
export type MarketResult = { status: "available" | "empty" | "unavailable"; retrievedAt: string; events: Array<{ title: string; url: string; markets: Array<{ question: string; outcomes: Array<{ name: string; price: number }>; updatedAt?: string }> }>; note: string };
export async function searchFootballMarkets(team: string, opponent?: string | null): Promise<MarketResult> {
  const key = `${normalize(team)}|${normalize(opponent ?? "")}`;
  const now = Date.now(), cached = cache.get(key);
  if (cached && cached.expires > now) return cached.value;
  const existing = pending.get(key); if (existing) return existing;
  const promise = (async (): Promise<MarketResult> => {
    const result: MarketResult = { status: "empty", retrievedAt: new Date().toISOString(), events: [], note: "Polymarket displayed prices are market-implied indicators, not verified probabilities, executable quotes or bookmaker odds. Prices may be stale or move; check the market's rules and liquidity." };
    if (normalize(team).length < 3 || (opponent && normalize(opponent).length < 3)) return result;
    try {
      const params = new URLSearchParams({ q: team.trim().slice(0, 100), events_status: "active", limit_per_type: "30" });
      const response = await fetch(`https://gamma-api.polymarket.com/public-search?${params}`, { signal: AbortSignal.timeout(6000), headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`Polymarket HTTP ${response.status}`);
      const data = await response.json() as Search;
      if (!Array.isArray(data.events)) throw new Error("Invalid market response");
      for (const event of data.events) {
        if (event.closed !== false || typeof event.title !== "string" || typeof event.slug !== "string" || !/^[a-z0-9-]+$/.test(event.slug) || !event.tags?.some((tag) => tag.slug === "soccer")) continue;
        if (!matchesName(event.title, team) || (opponent && !matchesName(event.title, opponent))) continue;
        const markets = (event.markets ?? []).flatMap((market) => {
          if (market.active !== true || market.closed !== false || market.acceptingOrders !== true || typeof market.question !== "string") return [];
          const names = values(market.outcomes), prices = values(market.outcomePrices);
          if (!names.length || names.length !== prices.length || names.some((n) => typeof n !== "string") || prices.some((p) => p === null || p === "" || !Number.isFinite(Number(p)) || Number(p) < 0 || Number(p) > 1)) return [];
          return [{ question: market.question, outcomes: names.map((name, i) => ({ name: name as string, price: Number(prices[i]) })), ...(typeof market.updatedAt === "string" ? { updatedAt: market.updatedAt } : {}) }];
        }).slice(0, 8);
        if (markets.length) result.events.push({ title: event.title, url: `https://polymarket.com/event/${event.slug}`, markets });
        if (result.events.length >= 5) break;
      }
      result.status = result.events.length ? "available" : "empty";
      cache.set(key, { value: result, expires: Date.now() + 60_000 });
    } catch { result.status = "unavailable"; }
    return result;
  })();
  pending.set(key, promise);
  try { return await promise; } finally { pending.delete(key); }
}
