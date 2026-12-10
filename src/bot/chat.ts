import { InputFile, type Bot, type Context } from "grammy";
import { renderParlayShareCard } from "./parlay-share-card.js";
import { askBiggy, type BiggyChatMessage, type ProposedParlay } from "../chat/assistant.js";
import { refundChatUsage, reserveChatUsage, reserveParlayUsage, type ChatTier } from "../chat/usage.js";
import { isSubscribed, upsertUser } from "../db/users.js";
import { getLinkForTelegram } from "../db/telegram-links.js";
import { getLinkedGoogleAccess } from "../db/google-accounts.js";
import { readWorkspace, writeWorkspace, validateWorkspace } from "../db/google-workspace.js";
import { createHash, randomUUID } from "node:crypto";
import { fetchMatchOdds, matchParlaySelectionOptions, bestParlayQuotes } from "../api-football/match-odds.js";
import { dbGet, dbRun } from "../db/client.js";

type Session = { history: BiggyChatMessage[]; messages?: BiggyChatMessage[]; parlay?: ProposedParlay; proposalId?: string; updated: number; chatId?: string; googleSub?: string };
const sessions = new Map<number, Session>();
const running = new Set<number>();
const SESSION_TTL = 24 * 60 * 60_000;

export function splitTelegramReply(text: string): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > 3900) {
    let split = rest.lastIndexOf("\n", 3900);
    if (split < 1000) split = rest.lastIndexOf(" ", 3900);
    if (split < 1) split = 3900;
    chunks.push(rest.slice(0, split));
    rest = rest.slice(split).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export async function clearChatSession(id: number): Promise<void> {
  const link = await getLinkForTelegram(id);
  const session: Session = { history: [], messages: [], updated: Date.now(), googleSub: link?.google_sub };
  sessions.set(id, session);
  await storeSession(id, session);
}

async function loadSession(id: number): Promise<Session | null> {
  const cached = sessions.get(id);
  if (cached) return cached;
  const row = await dbGet<{ data_json: string }>("SELECT data_json FROM telegram_chat_sessions WHERE telegram_id = ?", id);
  if (!row) return null;
  try { const session = JSON.parse(row.data_json) as Session; return Array.isArray(session.history) && Number.isFinite(session.updated) ? session : null; } catch { return null; }
}
async function storeSession(id: number, session: Session): Promise<void> {
  const data = JSON.stringify(session);
  if (Buffer.byteLength(data, "utf8") > 900_000) throw new Error("Telegram conversation is too large");
  await dbRun("INSERT INTO telegram_chat_sessions (telegram_id, data_json) VALUES (?, ?) ON CONFLICT(telegram_id) DO UPDATE SET data_json = excluded.data_json, updated_at = datetime('now')", id, data);
}

async function saveLinkedChat(telegramId: number, sub: string, session: Session): Promise<void> {
  if (!session.chatId) session.chatId = `telegram-${randomUUID()}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await getLinkForTelegram(telegramId))?.google_sub !== sub) throw new Error("Telegram account was disconnected");
    const workspace = await readWorkspace(sub);
    const allMessages = session.messages ?? session.history;
    const existing = workspace.data.chats.find((item) => (item as { id?: string }).id === session.chatId) as { messages?: BiggyChatMessage[] } | undefined;
    if (existing?.messages && !existing.messages.every((message, index) => allMessages[index]?.role === message.role && allMessages[index]?.content === message.content)) throw new Error("This conversation changed on another device");
    const messages = allMessages.map((item, index) => ({ id: `${session.chatId}-${index}`, ...item, ...(index === allMessages.length - 1 && session.parlay ? { parlay: session.parlay } : {}) }));
    const first = allMessages.find((item) => item.role === "user")?.content ?? "Telegram chat";
    const chat = { id: session.chatId, title: first.length > 34 ? `${first.slice(0, 34)}…` : first, messages, source: "telegram" };
    const otherChats = workspace.data.chats.filter((item) => (item as { id?: string }).id !== session.chatId);
    if (otherChats.length >= 100) throw new Error("Account workspace is full");
    const data = { ...workspace.data, chats: [chat, ...otherChats] };
    if (!validateWorkspace(data)) throw new Error("Account workspace is full");
    if (await writeWorkspace(sub, workspace.revision, data)) return;
  }
  throw new Error("Account workspace changed while saving Telegram chat");
}

async function approveLinkedParlay(id: number, sub: string, session: Session): Promise<string> {
  const proposal = session.parlay;
  if (!proposal) return "There’s no active proposal to approve. Ask me to build one first.";
  if (proposal.legs.some((leg) => !leg.fixtureId || Date.parse(leg.kickoffAt) <= Date.now())) return "One of those matches has already started or can’t be identified. Ask me for a fresh proposal.";
  const options = await Promise.all(proposal.legs.map(async (leg) => {
    const odds = await fetchMatchOdds(Number(leg.fixtureId), { home: leg.home, away: leg.away, kickoffAt: leg.kickoffAt });
    return "error" in odds ? [] : matchParlaySelectionOptions(odds, leg.selection, leg.home, leg.away);
  }));
  const quotes = bestParlayQuotes(options);
  if (!quotes) return "I couldn’t verify the current prices for every selection. Ask me for a fresh proposal before tracking.";
  if (quotes.some((quote, i) => quote.price !== proposal.legs[i].odds?.price)) {
    session.parlay = { ...proposal, legs: proposal.legs.map((leg, i) => ({ ...leg, odds: quotes[i] })) };
    await saveLinkedChat(id, sub, session);
    return `Prices changed:\n${proposal.legs.map((leg, i) => `${i + 1}. ${leg.selection}: ${quotes[i].price.toFixed(2)}`).join("\n")}\nCombined reference odds: ${quotes.reduce((total, quote) => total * quote.price, 1).toFixed(2)}. Review the selections and say approve again to track them.`;
  }
  const proposalId = session.proposalId ?? createHash("sha256").update(JSON.stringify([session.chatId, proposal.legs.map((leg) => [leg.fixtureId, leg.selection])])).digest("hex").slice(0, 24);
  const approvedId = `telegram-parlay-${proposalId}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await getLinkForTelegram(id))?.google_sub !== sub) throw new Error("Telegram account was disconnected");
    const workspace = await readWorkspace(sub);
    if (workspace.data.parlays.some((item) => (item as { id?: string }).id === approvedId)) { session.parlay = undefined; return "This parlay is already being tracked in your Biggy account."; }
    const data = { ...workspace.data, parlays: [{ ...proposal, id: approvedId, approvedAt: new Date().toISOString() }, ...workspace.data.parlays] };
    if (!validateWorkspace(data)) throw new Error("Account workspace is full");
    if (await writeWorkspace(sub, workspace.revision, data)) { session.parlay = undefined; await saveLinkedChat(id, sub, session).catch(() => undefined); return "Approved. Your parlay and matches are now tracked in your Biggy account."; }
  }
  throw new Error("Account workspace changed while saving approval");
}

/** Telegram uses the same verified football tools as web; conversations are private and short-lived. */
export async function handleFreeformMessage(ctx: Context, rawText: string, _bot?: Bot): Promise<void> {
  if (!ctx.from || ctx.chat?.type !== "private") return;
  const id = ctx.from.id;
  if (running.has(id)) { await ctx.reply("I’m still working on your last question. Please give me a moment."); return; }
  running.add(id);
  try {
    const user = await upsertUser(id, ctx.from.username, ctx.from.first_name);
    const link = await getLinkForTelegram(id);
    const tier: ChatTier = link ? (await getLinkedGoogleAccess(link.google_sub)).tier : isSubscribed(user) ? user.subscription_tier : "free";
    if (/^(?:(?:yes[, ]+|please )?(?:approve|track|save)(?: (?:it|this|the parlay|this parlay|and track(?: it)?))?(?: please)?|(?:let['’]?s|please) (?:approve|track|save)(?: it| this| the parlay)?)[.! ]*$/i.test(rawText.trim())) {
      const session = await loadSession(id);
      if (!link || tier === "free") { await ctx.reply("Connect your paid Biggy account at https://biggy.cc/#integrations to approve and track parlays."); return; }
      if (!session?.parlay || session.googleSub !== link.google_sub) { await ctx.reply("There’s no active proposal in this chat. Ask me to build one first."); return; }
      try {
        const proposal = session.parlay;
        const answer = await approveLinkedParlay(id, link.google_sub, session);
        await storeSession(id, session).catch(() => undefined);
        if (answer.startsWith("Approved.") && proposal) {
          try { await ctx.replyWithPhoto(new InputFile(await renderParlayShareCard(proposal), "biggy-parlay.png"), { caption: `${answer}\n\nForward this card to share your parlay. Odds are reference prices at approval.` }); }
          catch (error) { console.error("[telegram-chat] share card failed:", error instanceof Error ? error.message : "unknown error"); await ctx.reply(`${answer}\n\nYour share card could not be generated right now.`); }
        } else await ctx.reply(answer);
      }
      catch { await ctx.reply("I couldn’t safely verify or save this parlay. Please try again."); }
      return;
    }
    const principal = link ? `google:${link.google_sub}` : `telegram:${id}`;
    const reservedAt = new Date();
    const usage = await reserveChatUsage(principal, tier, false, reservedAt);
    if (!usage.allowed) { await ctx.reply("You’ve reached your daily chat limit. Visit biggy.cc for your plan options."); return; }
    let chargedParlay: Promise<boolean> | undefined;
    const old = await loadSession(id);
    let session: Session = old && old.googleSub === link?.google_sub && (link || Date.now() - old.updated < SESSION_TTL) ? old : { history: [], updated: Date.now(), googleSub: link?.google_sub };
    if (link && (!old || old.googleSub !== link.google_sub)) {
      const workspace = await readWorkspace(link.google_sub);
      const messages = workspace.data.messages.filter((item): item is BiggyChatMessage & { parlay?: ProposedParlay; error?: boolean; thinking?: boolean } => {
        const message = item as Partial<BiggyChatMessage>;
        return (message.role === "user" || message.role === "assistant") && typeof message.content === "string";
      }).filter((item) => !item.error && !item.thinking);
      session = { ...session, messages: messages.map(({ role, content }) => ({ role, content })), history: messages.slice(-12).map(({ role, content }) => ({ role, content })), parlay: [...messages].reverse().find((item) => item.parlay)?.parlay };
    }
    if (link && session.chatId) {
      const workspace = await readWorkspace(link.google_sub);
      const chat = workspace.data.chats.find((item) => (item as { id?: string }).id === session.chatId) as { messages?: (BiggyChatMessage & { parlay?: ProposedParlay })[] } | undefined;
      const remote = chat?.messages;
      const local = session.messages ?? session.history;
      if (remote && local.every((message, index) => remote[index]?.role === message.role && remote[index]?.content === message.content)) {
        session.messages = remote.map(({ role, content }) => ({ role, content }));
        session.history = session.messages.slice(-12);
        session.parlay = [...remote].reverse().find((message) => message.parlay)?.parlay ?? session.parlay;
      } else if (remote && !remote.every((message, index) => local[index]?.role === message.role && local[index]?.content === message.content)) {
        session.chatId = `telegram-${randomUUID()}`;
      }
    }
    try {
      await ctx.replyWithChatAction("typing").catch(() => undefined);
      const result = await askBiggy(rawText.slice(0, 2000), session.history, "UTC", undefined, tier === "pro" || tier === "max", () => chargedParlay ??= reserveParlayUsage(principal, tier, reservedAt), session.parlay);
      const exchange = [{ role: "user" as const, content: rawText.slice(0, 2000) }, { role: "assistant" as const, content: result.answer }];
      session.messages = [...(session.messages ?? session.history), ...exchange];
      session.history = [...session.history, ...exchange].slice(-12);
      session.parlay = result.parlay ?? session.parlay;
      if (result.parlay) session.proposalId = randomUUID();
      if (link && !session.chatId) session.chatId = `telegram-${randomUUID()}`;
      session.updated = Date.now();
      if (sessions.size >= 1000 && !sessions.has(id)) sessions.delete(sessions.keys().next().value!);
      sessions.set(id, session);
      let saveWarning = "";
      try { await storeSession(id, session); } catch { saveWarning = "\n\nI couldn’t save this conversation right now."; }
      if (link) {
        try { await saveLinkedChat(id, link.google_sub, session); }
        catch (error) { console.error("[telegram-chat] could not save linked chat:", error instanceof Error ? error.message : "unknown error"); saveWarning = "\n\nI couldn’t sync this conversation to your account right now."; }
      }
      const card = result.parlay ? `\n\n${result.parlay.legs.map((leg, index) => `${index + 1}. ${leg.home} vs ${leg.away}: ${leg.selection}${leg.odds ? ` (${leg.odds.price.toFixed(2)})` : ""}`).join("\n")}\n${result.parlay.legs.every((leg) => leg.odds?.price) ? `Estimated combined odds: ${result.parlay.legs.reduce((n, leg) => n * leg.odds!.price, 1).toFixed(2)}. Prices may come from different sources; confirm at your sportsbook.` : "Current combined odds could not be verified."}\n\nTell me what you’d like to change, or say approve to track it.` : "";
      for (const part of splitTelegramReply(`${result.answer}${card}${saveWarning}`.replace(/\*\*/g, ""))) await ctx.reply(part);
    } catch (error) {
      const hadParlayCharge = chargedParlay ? await chargedParlay.catch(() => false) : false;
      await refundChatUsage(principal, tier, hadParlayCharge, reservedAt).catch(() => undefined);
      console.error("[telegram-chat] request failed:", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("I couldn’t complete that request just now. Please try again.");
    }
  } finally { running.delete(id); }
}
