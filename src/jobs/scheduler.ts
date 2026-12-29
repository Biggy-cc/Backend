import cron from "node-cron";
import { getBot } from "../bot/index.js";
import { isApiFootballFreeQuotaMode } from "../api-football/config.js";
import { refreshTrackRecordInBackground } from "../api/track-record.js";
import { getFootballDataProvider } from "../providers/football.js";
import { runDailyDrop, runRefreshPicks } from "./daily-drop.js";
import { runNewsBroadcast } from "./news-broadcast.js";
import { runOddsWatcher } from "./odds-watcher.js";
import { postNewWins } from "../social/posts.js";
import { runLiveSocialUpdates, selectFeaturedMatches } from "../social/live-updates.js";
import { runResultsRoundups } from "../social/results-roundup.js";
import { runDailySlate } from "../social/editorial-slate.js";
import { runGrowthIntroduction } from "../social/growth.js";
import { runQuietDay } from "../social/quiet-day.js";
import { runAutoReplies } from "../social/auto-replies.js";
import { qualityReport } from "../chat/quality.js";

export function startScheduler() {
  cron.schedule("15 8 * * *", () => {
    void qualityReport(7).then((issues) => console.log("[quality-report] last_7_days", JSON.stringify(issues))).catch(() => console.warn("[quality-report] Could not load aggregates"));
  }, { timezone: "UTC" });
  const dailySchedule = process.env.DAILY_CRON ?? "0 8 * * *";
  const freeApiFootball =
    getFootballDataProvider() === "api-football" && isApiFootballFreeQuotaMode();

  // Free API-Football: one midday refresh max (not noon+6pm)
  const refreshSchedule =
    process.env.PICKS_REFRESH_CRON ??
    (freeApiFootball ? "0 14 * * *" : "0 12,18 * * *");
  const winCheckSchedule = process.env.SOCIAL_WIN_CRON ?? "*/30 14-23 * * *";

  if (process.env.LEGACY_AUTOMATED_PICKS === "1") cron.schedule(dailySchedule, async () => {
    const bot = getBot();
    if (!bot) {
      console.warn("[cron] Bot not ready — skipping daily drop");
      return;
    }
    await runDailyDrop(bot);
  });

  if (process.env.LEGACY_AUTOMATED_PICKS === "1") cron.schedule(refreshSchedule, async () => {
    const bot = getBot();
    if (!bot) {
      console.warn("[refresh] Bot not ready — skipping pick refresh");
      return;
    }
    await runRefreshPicks(bot);
  });

  if (process.env.LEGACY_AUTOMATED_PICKS === "1") cron.schedule(winCheckSchedule, async () => {
    const bot = getBot();
    if (!bot) {
      console.warn("[social] Bot not ready — skipping win check");
      return;
    }
    try {
      await postNewWins(bot);
    } catch (err) {
      console.error("[social] Win check failed:", err);
    }
  });

  // Keep /api/track-record warm — never recompute on the request path.
  const trackRecordSchedule =
    process.env.TRACK_RECORD_CRON ?? "5,35 * * * *";
  cron.schedule(trackRecordSchedule, () => {
    refreshTrackRecordInBackground();
  });
  // Warm once shortly after boot
  setTimeout(() => refreshTrackRecordInBackground(), 15_000);

  // Free API-Football: ~8 watches/day (fresh enough, ~2–4 odds calls each when card exists)
  // Paid / TxLINE: every 30m unless overridden
  const oddsWatchSchedule =
    process.env.ODDS_WATCH_CRON?.trim() === "off"
      ? null
      : process.env.ODDS_WATCH_CRON?.trim() ||
        (freeApiFootball ? "0 7,9,11,13,15,17,19,21 * * *" : "*/30 * * * *");

  if (oddsWatchSchedule && process.env.LEGACY_AUTOMATED_PICKS === "1") {
    cron.schedule(oddsWatchSchedule, async () => {
      const bot = getBot();
      if (!bot) {
        console.warn("[odds-watch] Bot not ready — skipping");
        return;
      }
      try {
        await runOddsWatcher(bot);
      } catch (err) {
        console.error("[odds-watch] Failed:", err);
      }
    });
  }

  // Free: one news digests/day (RSS is free; fixture list is cached)
  const newsSchedule =
    process.env.NEWS_CRON ?? (freeApiFootball ? "0 9 * * *" : "0 7,11,15,19 * * *");
  if (process.env.LEGACY_AUTOMATED_NEWS === "1") cron.schedule(newsSchedule, async () => {
    const bot = getBot();
    if (!bot) {
      console.warn("[news] Bot not ready — skipping");
      return;
    }
    try {
      await runNewsBroadcast(bot);
    } catch (err) {
      console.error("[news] Failed:", err);
    }
  });

  if (process.env.X_LIVE_UPDATES === "1") cron.schedule(process.env.X_LIVE_UPDATES_CRON ?? "* * * * *", () => {
    void runLiveSocialUpdates().catch((err) => console.error("[social] Live update failed:", err));
  });
  if (process.env.X_LIVE_UPDATES === "1") cron.schedule(process.env.X_DAILY_SLATE_CRON ?? "0 9-21 * * *", () => {
    void runDailySlate(selectFeaturedMatches).catch((err) => console.error("[social] Daily slate failed:", err));
  }, { timezone: "UTC" });
  if (process.env.X_LIVE_UPDATES === "1") cron.schedule(process.env.X_GROWTH_CRON ?? "30 10 * * *", () => {
    void runGrowthIntroduction().catch((err) => console.error("[social] Introduction failed:", err));
  }, { timezone: "UTC" });
  if (process.env.X_LIVE_UPDATES === "1") cron.schedule(process.env.X_QUIET_DAY_CRON ?? "15 13 * * *", () => {
    void runQuietDay().catch((err) => console.error("[social] Quiet-day post failed:", err));
  }, { timezone: "UTC" });
  if (process.env.X_AUTO_REPLY_ENABLED === "1" && process.env.X_AUTO_REPLY_APPROVED === "1") cron.schedule(process.env.X_AUTO_REPLY_CRON ?? "*/10 * * * *", () => {
    void runAutoReplies().catch((err) => console.error("[social] Auto reply failed:", err));
  }, { timezone: "UTC" });
  if (process.env.X_LIVE_UPDATES === "1") cron.schedule(process.env.X_RESULTS_ROUNDUP_CRON ?? "15 0-3,20-23 * * *", () => {
    void runResultsRoundups().catch((err) => console.error("[social] Results roundup failed:", err));
  }, { timezone: "UTC" });

  const socialMode =
    process.env.SOCIAL_MODE?.trim().toLowerCase() === "auto" ? "auto/X" : "manual/Telegram";
  console.log(
    `Scheduler: daily ${dailySchedule} UTC, refresh ${refreshSchedule} UTC, odds-watch ${oddsWatchSchedule ?? "off"} UTC, news ${newsSchedule} UTC, social wins ${winCheckSchedule} UTC (${socialMode})${freeApiFootball ? " [api-football free-quota mode]" : ""}`
  );
}
