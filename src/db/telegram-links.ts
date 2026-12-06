import { dbGet, dbRun } from "./client.js";

export type TelegramLink = { telegram_id: number; google_sub: string; username: string | null; first_name: string | null };

export async function getLinkForTelegram(id: number): Promise<TelegramLink | null> {
  return await dbGet<TelegramLink>("SELECT telegram_id, google_sub, username, first_name FROM telegram_google_links WHERE telegram_id = ?", id) ?? null;
}
export async function getLinkForGoogle(sub: string): Promise<TelegramLink | null> {
  return await dbGet<TelegramLink>("SELECT telegram_id, google_sub, username, first_name FROM telegram_google_links WHERE google_sub = ?", sub) ?? null;
}
export async function connectTelegram(sub: string, id: number, username?: string, firstName?: string): Promise<boolean> {
  const row = await dbGet<{ telegram_id: number }>(`INSERT INTO telegram_google_links (telegram_id, google_sub, username, first_name)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING telegram_id`, id, sub, username ?? null, firstName ?? null);
  if (row) return true;
  const existing = await getLinkForTelegram(id);
  return existing?.google_sub === sub;
}
export async function disconnectTelegram(sub: string): Promise<void> {
  await dbRun("DELETE FROM telegram_google_links WHERE google_sub = ?", sub);
}
