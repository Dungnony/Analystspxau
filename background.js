// Shared helpers + pure analysis engine (also used by tools/backtest.mjs)
importScripts("shared.js", "pa.js", "engine.js", "forecast.js", "gemini.js", "zalo.js");
// Optional personal defaults (Zalo token...), see config.local.js; absent in a shared copy
try {
  importScripts("config.local.js");
} catch (_) {}

// Fill empty settings from config.local.js so they need not be typed in
async function applyLocalConfig() {
  const local = globalThis.XAU_LOCAL_CONFIG;
  if (!local) return;
  const cur = await chrome.storage.local.get(["zaloToken", "zaloChatId", "zaloAuto", "geminiApiKey"]);
  const patch = {};
  if (!cur.geminiApiKey && local.geminiApiKey) patch.geminiApiKey = local.geminiApiKey;
  if (!cur.zaloToken && local.zaloToken) patch.zaloToken = local.zaloToken;
  if (!cur.zaloChatId && local.zaloChatId) patch.zaloChatId = local.zaloChatId;
  if (cur.zaloAuto === undefined && local.zaloAuto !== undefined) patch.zaloAuto = !!local.zaloAuto;
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
}
applyLocalConfig().catch((e) => console.warn("config.local.js:", e.message));

chrome.action.onClicked.addListener((tab) => {
  if (tab?.url?.includes("tradingview.com/chart") && /BTCUSD|BTC.USD/i.test((tab.title || "") + " " + tab.url)) {
    chrome.tabs.create({url:chrome.runtime.getURL("mobile/btc.html")});
    return;
  }
  if (tab?.id && tab.url && tab.url.includes("tradingview.com/chart")) {
    chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" }, () => {
      // No content script in this tab: it was open before the extension was installed or
      // reloaded. Reload it so the hook and HUD get injected, instead of doing nothing.
      if (chrome.runtime.lastError) chrome.tabs.reload(tab.id);
    });
  } else {
    chrome.tabs.create({ url: "https://www.tradingview.com/chart/?symbol=OANDA%3AXAUUSD" });
  }
});

const apiCandleCache = new Map();
let newsCache = { events: [], fetchedAt: 0, ok: false, lastAttemptAt: 0 };

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === "AbortError") throw new Error(`Hết thời gian chờ (${Math.round(timeoutMs / 1000)}s): ${new URL(url).host}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ==================== HIGH-IMPACT USD NEWS FILTER ====================
// The service worker is killed when idle, so the news cache is mirrored to
// chrome.storage.session; otherwise every wake-up re-downloads the calendar and
// ForexFactory starts refusing requests.
async function loadNewsCacheFromSession() {
  if (newsCache.fetchedAt > 0 || newsCache.lastAttemptAt > 0) return;
  try {
    const res = await chrome.storage.session.get("xauNewsCache");
    if (res?.xauNewsCache) newsCache = { ...newsCache, ...res.xauNewsCache };
  } catch (_) {}
}

async function getUsdHighImpactNews() {
  await loadNewsCacheFromSession();
  const now = Date.now();
  const NEWS_TTL = 30 * 60 * 1000;
  const RETRY_AFTER_FAIL = 5 * 60 * 1000;

  const freshEnough = newsCache.ok && now - newsCache.fetchedAt < NEWS_TTL;
  const recentlyFailed = now - newsCache.lastAttemptAt < RETRY_AFTER_FAIL;
  if (freshEnough || recentlyFailed) {
    return evaluateNewsWindow(newsCache.events, now, newsCache.ok);
  }

  newsCache.lastAttemptAt = now;
  try {
    const res = await fetchWithTimeout("https://nfs.faireconomy.media/ff_calendar_thisweek.json", {}, 6000);
    if (res.ok) {
      const raw = await res.json();
      if (Array.isArray(raw)) {
        const usdHigh = raw
          .filter((ev) => ev && ev.country === "USD" && ev.impact === "High" && ev.date)
          .map((ev) => ({
            title: ev.title || "USD High Impact",
            timeMs: new Date(ev.date).getTime()
          }))
          .filter((ev) => !Number.isNaN(ev.timeMs))
          .sort((a, b) => a.timeMs - b.timeMs);

        newsCache = { events: usdHigh, fetchedAt: now, ok: true, lastAttemptAt: now };
      }
    }
  } catch (_) {}

  try {
    await chrome.storage.session.set({ xauNewsCache: newsCache });
  } catch (_) {}

  // A stale-but-valid calendar (fetched earlier this session) is still usable
  const usable = newsCache.fetchedAt > 0 && now - newsCache.fetchedAt < 24 * 3600 * 1000;
  return evaluateNewsWindow(newsCache.events, now, usable);
}

function evaluateNewsWindow(events, now, calendarOk = true) {
  if (!calendarOk) {
    return {
      isDanger: false,
      unavailable: true,
      badge: "⚠️ Lỗi lịch tin - tự kiểm tra!",
      detail: null
    };
  }
  if (!events || events.length === 0) {
    return {
      isDanger: false,
      badge: "🟢 Lịch tin: Bình thường",
      detail: null
    };
  }

  for (const ev of events) {
    const diffMin = Math.round((ev.timeMs - now) / 60000);
    if (diffMin >= -25 && diffMin <= 20) {
      const timeDesc = diffMin > 0 ? `sau ${diffMin}p` : diffMin === 0 ? "ĐANG RA TIN" : `${Math.abs(diffMin)}p trước`;
      return {
        isDanger: true,
        badge: `🔴 TIN ĐỎ USD: ${ev.title} (${timeDesc})`,
        detail: `${ev.title} (${timeDesc})`
      };
    }
  }

  const upcoming = events.find((ev) => ev.timeMs > now && ev.timeMs - now <= 36 * 3600 * 1000);
  if (upcoming) {
    const minsLeft = Math.round((upcoming.timeMs - now) / 60000);
    const hrs = Math.floor(minsLeft / 60);
    const mins = minsLeft % 60;
    const countdown = hrs > 0 ? `${hrs}h${mins}p` : `${mins}p`;
    return {
      isDanger: false,
      badge: `🟢 Tin Đỏ kế: ${upcoming.title} (${countdown})`,
      detail: `${upcoming.title} sau ${countdown}`
    };
  }

  return {
    isDanger: false,
    badge: "🟢 Không có Tin Đỏ USD gần",
    detail: null
  };
}

// ==================== MULTI-TIER CANDLE FETCHER ====================
const TD_INTERVAL_MAP = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "30m": "30min",
  "1h": "1h",
  "4h": "4h"
};

async function fetchTwelveDataCandles(interval, apiKey, limit = 120) {
  const tdTf = TD_INTERVAL_MAP[interval] || "15min";
  const cacheKey = `TD:${tdTf}`;
  const ttl = interval === "4h" ? 240000 : 25000;
  const cached = apiCandleCache.get(cacheKey);
  if (cached && Date.now() - cached.updatedAt < ttl) {
    return cached.candles;
  }

  const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${tdTf}&outputsize=${limit}&timezone=UTC&apikey=${encodeURIComponent(apiKey.trim())}`;
  const res = await fetchWithTimeout(url, {}, 8000);
  if (!res.ok) throw new Error(`TwelveData HTTP ${res.status}`);
  const json = await res.json();
  if (json.status === "error" || !Array.isArray(json.values)) {
    throw new Error(json.message || "TwelveData không trả về nến XAU/USD");
  }

  const candles = json.values
    .map((v) => {
      const iso = v.datetime.includes(" ") ? v.datetime.replace(" ", "T") + "Z" : v.datetime + "T00:00:00Z";
      return {
        time: new Date(iso).getTime(),
        open: parseFloat(v.open),
        high: parseFloat(v.high),
        low: parseFloat(v.low),
        close: parseFloat(v.close),
        volume: parseFloat(v.volume || "0")
      };
    })
    .filter((c) => !Number.isNaN(c.time))
    .reverse();

  if (candles.length < 30) throw new Error("TwelveData không đủ dữ liệu nến");
  apiCandleCache.set(cacheKey, { candles, updatedAt: Date.now() });
  return candles;
}

async function fetchBinancePaxgCandles(interval, limit = 200) {
  const safeInterval = ["1m", "5m", "15m", "30m", "1h", "4h"].includes(interval) ? interval : "15m";
  // Analysis runs every 1.5 s: reuse a fresh copy (short for the entry TF, longer for H1/H4)
  const cacheKey = `PAXG:${safeInterval}`;
  const ttl = safeInterval === "4h" || safeInterval === "1h" ? 60000 : 1200;
  const cached = apiCandleCache.get(cacheKey);
  if (cached && Date.now() - cached.updatedAt < ttl) return cached.candles;
  const url = `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${safeInterval}&limit=${limit}`;
  const res = await fetchWithTimeout(url, {}, 8000);
  if (!res.ok) throw new Error(`Lỗi tải nến ${safeInterval} (${res.status})`);
  const raw = await res.json();
  const candles = raw.map((k) => ({
    time: k[0],
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    volume: parseFloat(k[5])
  }));
  // PAXG trades 24/7 but spot gold does not: weekend / daily-break bars would distort
  // structure, swings and ATR. Keep only bars opened while gold is trading (+ the live bar).
  const last = candles.at(-1);
  const out = candles.filter((c) => c === last || XauShared.isGoldMarketOpen(c.time));
  apiCandleCache.set(cacheKey, { candles: out, updatedAt: Date.now() });
  return out;
}

function applyOffset(candles, offset) {
  if (!offset) return candles;
  return candles.map((c) => ({
    ...c,
    open: c.open + offset,
    high: c.high + offset,
    low: c.low + offset,
    close: c.close + offset
  }));
}

async function resolveCandlesForTf(interval, wsCandlesInput, twelveDataKey, tvLivePrice, wsReceivedAt = null) {
  // The content script already caches by frame. Never borrow candles from another tab.
  const maxWsAge = interval === "4h" ? 1800000 : 300000;
  if (Array.isArray(wsCandlesInput) && wsCandlesInput.length >= 45 &&
      Date.now() - wsReceivedAt < maxWsAge &&
      Date.now() < wsCandlesInput.at(-1).time + XauForecast.TF_MS[interval]) {
    const copy = wsCandlesInput.map((c) => ({ ...c }));
    if (tvLivePrice && tvLivePrice > 1000 && copy.length > 0) {
      const last = copy[copy.length - 1];
      last.close = tvLivePrice;
      last.high = Math.max(last.high, tvLivePrice);
      last.low = Math.min(last.low, tvLivePrice);
    }
    return { candles: copy, feedSource: "⚡ LIVE TV" };
  }

  if (twelveDataKey && twelveDataKey.trim()) {
    try {
      const tdCandles = await fetchTwelveDataCandles(interval, twelveDataKey, 125);
      const offset = tvLivePrice && tvLivePrice > 1000 ? tvLivePrice - tdCandles.at(-1).close : 0;
      return { candles: applyOffset(tdCandles, offset), feedSource: "🌐 TwelveData" };
    } catch (_) {}
  }

  const paxg = await fetchBinancePaxgCandles(interval, 200);
  const offset = tvLivePrice && tvLivePrice > 1000 ? tvLivePrice - paxg.at(-1).close : 0;
  return {
    candles: applyOffset(paxg, offset),
    feedSource: "📡 PAXG dự phòng"
  };
}

// ==================== CORE MULTI-TIMEFRAME ANTI-REPAINT ENGINE ====================
async function buildMarketSnapshot(payload) {
  const {
    interval = "15m",
    tvLivePrice = null,
    slMultiplier = 1.5,
    useSmcFilter = true,
    useNewsFilter = true,
    twelveDataKey = "",
    wsCandles = null,
    wsCandlesAt = null,
    wsH4Candles = null,
    wsH4CandlesAt = null,
    wsH1Candles = null,
    wsH1CandlesAt = null
  } = payload;

  // Top-down: H4 (trend) → H1 (structure) → entry TF. H1 is not needed when the entry TF is H1/H4.
  const needH1 = !["1h", "4h"].includes(interval);
  const [ltfResolved, h4Resolved, h1Resolved, newsInfo] = await Promise.all([
    resolveCandlesForTf(interval, wsCandles, twelveDataKey, tvLivePrice, wsCandlesAt),
    interval === "4h"
      ? Promise.resolve(null)
      : resolveCandlesForTf("4h", wsH4Candles, twelveDataKey, tvLivePrice, wsH4CandlesAt),
    needH1
      ? resolveCandlesForTf("1h", wsH1Candles, twelveDataKey, tvLivePrice, wsH1CandlesAt).catch(() => null)
      : Promise.resolve(null),
    getUsdHighImpactNews()
  ]);

  return XauEngine.analyzeMarket({
    ltfCandles: ltfResolved.candles,
    h4Candles: h4Resolved ? h4Resolved.candles : ltfResolved.candles,
    h1Candles: h1Resolved ? h1Resolved.candles : null,
    livePrice: tvLivePrice,
    interval,
    slMultiplier,
    paOpts: {requireSmc: payload.paOpts?.requireSmc === true},
    useSmcFilter,
    useNewsFilter,
    newsInfo,
    nowMs: Date.now(),
    feedSource: ltfResolved.feedSource,
    h4Source: h4Resolved ? h4Resolved.feedSource : ltfResolved.feedSource,
    h1Source: h1Resolved ? h1Resolved.feedSource : null
  });
}

// ==================== GEMINI VISION + MULTI-TIMEFRAME AI ====================
// Prompt, API call and merge rules live in gemini.js (shared with the phone app)
async function analyzeWithGeminiVision(payload) {
  const { apiKey, model, screenshotDataUrl = null, useNewsFilter = true } = payload;
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Chưa có Gemini API Key. Hãy mở tab ⚙ Cấu hình để dán Key và bấm Lưu.");
  }
  const baseData = await buildMarketSnapshot(payload);
  const ctx = payload.historyForecast ? { ...baseData.rawContextForAI, historyForecast: payload.historyForecast } : baseData.rawContextForAI;
  const { hasImage, body } = XauGemini.buildRequestBody(ctx, screenshotDataUrl);
  const out = await XauGemini.generate({
    apiKey,
    model,
    body,
    fetchImpl: (url, options) => fetchWithTimeout(url, options, 90000)
  });
  // Google retired the configured model: remember the one that worked
  if (out.replaced) await chrome.storage.local.set({ geminiModel: out.model });
  const data = XauGemini.mergeResult(baseData, out.data, { model: out.model, hasImage, useNewsFilter });
  data.aiModel = out.model;
  data.aiModelReplaced = out.replaced ? model || "(trống)" : null;
  data.aiModelBusy = out.busy || null;
  return data;
}

// ==================== FORECAST FROM HISTORY (forecast.js) ====================
const runForecast = XauForecast.createService(async (pathQ) => {
  const host = pathQ.startsWith("/fapi/") ? "https://fapi.binance.com" : "https://api.binance.com";
  const res = await fetchWithTimeout(host + pathQ, {}, 15000);
  if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
  return res.json();
});

// ==================== MESSAGE ROUTER ====================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "OPEN_BTC") {
    chrome.tabs.create({url:chrome.runtime.getURL("mobile/btc.html")});
    sendResponse({ok:true}); return;
  }
  if (msg.type === "CAPTURE_TAB") {
    const winId = sender?.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
    chrome.tabs.captureVisibleTab(winId, { format: "jpeg", quality: 84 }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || "Capture failed" });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }

  if (msg.type === "ANALYZE_XAUUSD") {
    buildMarketSnapshot(msg.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  // Zalo Bot API has no CORS headers: content scripts send through here (host permission)
  if (msg.type === "ZALO_SEND" || msg.type === "ZALO_FIND_CHATS") {
    (async () => {
      const cfg = await chrome.storage.local.get(["zaloToken", "zaloChatId"]);
      const token = msg.token ?? cfg.zaloToken;
      if (msg.type === "ZALO_FIND_CHATS") return XauZalo.findChats({ token });
      return XauZalo.sendMessage({ token, chatId: msg.chatId ?? cfg.zaloChatId, text: msg.text });
    })()
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "XAU_FORECAST") {
    runForecast(msg.tf, msg.feed === "PAXG" ? "PAXG" : "XAUUSDT", !!msg.full)
      .then((data) => sendResponse({ ok: true, data })).catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "ANALYZE_GEMINI_VISION") {
    analyzeWithGeminiVision(msg.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
