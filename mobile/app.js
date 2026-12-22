/*
 * XAU Pro — phone web app (PWA).
 * Same engine (lib/engine.js), trade lifecycle (lib/shared.js) and Gemini rules (lib/gemini.js)
 * as the Chrome extension. Market data: XAUUSDT (Binance gold perpetual, REST + WebSocket) shifted
 * onto XAU/USD spot; PAXG/USDT is the fallback when the futures API cannot be reached.
 */
(() => {
  "use strict";
  const Shared = window.XauShared;
  const Engine = window.XauEngine;
  const Gemini = window.XauGemini;
  const Zalo = window.XauZalo;
  const Forecast = window.XauForecast;
  const Market = window.XauMarket;
  const book = Market.createBook();
  const frames = {};
  const streamTfs = ["1m", "5m", "15m", "30m", "1h"];
  const $ = (id) => document.getElementById(id);
  // Android APK (android/): native bridge for notifications, vibration, screen-on and background mode
  const Native = window.XauNative || null;
  // The APK already pads the WebView clear of the system bars; newer WebViews also report
  // env(safe-area-inset-*), which would double the gap
  if (Native) {
    document.documentElement.style.setProperty("--safe-top", "0px");
    document.documentElement.style.setProperty("--safe-bot", "0px");
  }

  const TFS = ["1m", "5m", "15m", "30m", "1h", "4h"];
  const TF_LABEL = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4" };
  const TF_MS = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "4h": 14400e3 };
  const TV_RES = { "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60", "4h": "240" };
  // tools/backtest.mjs, rules v3.2, PAXG, spread $0.30 (12/2026)
  const BT_NOTES = {
    "1m": "Backtest PA M1 trên PAXG (60 ngày): thắng 55%, +0.03R/kèo (trước 50%, 0R). Dùng khi ATR M5 > $10; M5 tốt hơn.",
    "5m": "PA M5 · TP1 1R · ATR từ $2 đến dưới $5. XAUUSDT 01/01–15/12/2026 · TP1 130/242 (53,7%) · +11,76R sau spread $0,50. Mẫu dùng để tinh chỉnh, chưa tính trượt giá.",
    "15m": "Backtest PA M15 trên PAXG (1 năm): thắng 51%, khoảng hòa vốn. Nên dùng M5.",
    "30m": "M30: chưa backtest luật Price Action. SL $5-10 thường nhỏ hơn 1 ATR: rất ít kèo.",
    "1h": "H1: SL scalping $5-10 nhỏ hơn 1 ATR H1, gần như không có kèo. Dùng M5 hoặc M1.",
    "4h": "H4: SL scalping $5-10 quá nhỏ so với biến động H4, gần như không có kèo. Dùng M5 hoặc M1."
  };
  const REST_HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"];
  // Measured against OANDA:XAUUSD on TradingView (12/2026): XAUUSDT sits a steady ~$3.7 above it
  // (±0.2 live, M5 body error $0.26); PAXG sits ~$21 below, wanders by several $, body error $0.73.
  const FEEDS = {
    XAUUSDT: {
      rest: ["https://fapi.binance.com"],
      klines: "/fapi/v1/klines?symbol=XAUUSDT",
      price: "/fapi/v1/ticker/price?symbol=XAUUSDT",
      ws: ["wss://fstream.binance.com/market"],
      streams: ["xauusdt@aggTrade", "xauusdt@markPrice@1s"],
      sym: "xauusdt"
    },
    PAXG: {
      rest: REST_HOSTS,
      klines: "/api/v3/klines?symbol=PAXGUSDT",
      price: "/api/v3/ticker/price?symbol=PAXGUSDT",
      ws: ["wss://data-stream.binance.vision", "wss://stream.binance.com:9443"],
      streams: ["paxgusdt@aggTrade", "paxgusdt@bookTicker"],
      sym: "paxgusdt"
    }
  };
  const OFFSET_KEY = "xau_m_offset2"; // (the old key held PAXG gaps, wrong for XAUUSDT)
  const NEWS = { isDanger: false, unavailable: true, badge: "📅 Lịch tin: tự kiểm tra", detail: null };
  const ACTIONABLE = ["BUY", "SELL", "BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP"];
  const isTradable = (sig) => ["BUY", "SELL", "BUY_STOP", "SELL_STOP"].includes(sig);
  const ANALYSIS_INTERVAL_MS = 1000;
  const needH1 = () => !["1h", "4h"].includes(cfg.tf);
  // tools/backtest.mjs --limits with the scalping stop ($5-10, TP2 <= $20), PAXG, 12/2026
  const LIMIT_BT_NOTES = {
    "5m": "XAUUSDT M5, 01/01–15/12/2026 · Đặt SELL LIMIT trực tiếp tại vùng cho 251/538 lệnh đạt TP1 (46,7%), tổng −60,07R sau spread. Vùng dùng để theo dõi và chờ mẫu nến.",
    default: "Đặt LIMIT thẳng tại vùng lỗ trong backtest M5 (mọi hạng). Dùng vùng này để chờ mẫu nến Price Action, không đặt lệnh mù."
  };
  const GRADE_TXT = { A: "Hạng A · thuận H4 + khung", B: "Hạng B · chỉ thuận H4", C: "Hạng C · ngược H4" };

  // ==================== STORAGE ====================
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : JSON.parse(v);
      } catch (_) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (_) {}
    }
  };

  const cfg = Object.assign(
    { tf: "5m", cap: 1000, risk: 0.5, one: true, cost: 0.50, maxLoss: 2, slm: 1.5, smc: true, autolog: true, sound: true, wake: false, bg: false, tdKey: "", gmKey: "", gmModel: "", zlToken: "", zlChat: "", zlAuto: false },
    store.get("xau_m_cfg", {})
  );
  if (!cfg.costProfile393) {
    if (cfg.cost === 0.30) cfg.cost = 0.50;
    cfg.costProfile393 = true;
    store.set("xau_m_cfg", cfg);
  }
  // Personal defaults bundled from config.local.js (Zalo token...): fill only empty settings
  const LOCAL = window.XAU_LOCAL_CONFIG || {};
  if (!cfg.zlToken && LOCAL.zaloToken) cfg.zlToken = LOCAL.zaloToken;
  if (!cfg.gmKey && LOCAL.geminiApiKey) cfg.gmKey = LOCAL.geminiApiKey;
  if (!cfg.zlChat && LOCAL.zaloChatId) cfg.zlChat = LOCAL.zaloChatId;
  if (!("zlAuto" in store.get("xau_m_cfg", {})) && LOCAL.zaloAuto !== undefined) cfg.zlAuto = !!LOCAL.zaloAuto;
  // Google retired gemini-2.x for new keys: drop the old saved default, Gemini.generate picks a live model
  if (/^gemini-2\.[05]-flash$/.test(cfg.gmModel)) cfg.gmModel = "";
  const saveCfg = () => store.set("xau_m_cfg", cfg);

  const state = {
    ltf: [],
    h4: [],
    rawPrice: null,
    price: null,
    h1all: [], // long H1 series: H1 = its tail, H4 = built from it on New York time
    feed: "XAUUSDT",
    indexPrice: null, // Binance gold index (from markPrice), last-resort calibration
    skew: 0, // exchange clock - phone clock, so a wrong phone clock cannot reject good quotes
    rawAt: 0,
    offset: 0, // spot - feed, see refreshOffset()
    offsetSource: "",
    offsetGoodAt: 0, // last time a fresh spot quote confirmed the offset
    offsetSamples: [],
    offsetAt: 0,
    lastTickAt: 0,
    tickCount: 0,
    lastAnalyzedAt: 0,
    algoResult: null,
    result: null,
    aiLockUntil: 0,
    // Trades still open from v3.7.0 or older used the old calibration: flag them
    journal: store.get("xau_m_journal", []).map((t) => (t.px || Shared.isFinal(t) ? t : { ...t, oldPrice: true })),
    checkedAt: store.get("xau_m_checked", 0),
    checkedSavedAt: 0,
    ws: null,
    wsHost: 0,
    wsRetry: 2000,
    loadSeq: 0,
    aiImage: null
  };

  // ==================== HELPERS ====================
  const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "--");
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const stars = (n) => "★".repeat(n) + "☆".repeat(Math.max(0, 3 - n));
  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("on"), 2600);
  }
  const marketOpen = () => Shared.isGoldMarketOpen(Date.now());

  async function getJson(path, hosts = REST_HOSTS) {
    let lastErr;
    for (const host of hosts) {
      try {
        const res = await fetch(host + path, { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  // Gold is closed on weekends and one hour a day but the Binance contracts are not: those bars are
  // dropped (the live one is kept), reading further back until `limit` bars remain.
  async function fetchKlines(tf, limit = 300, feed = state.feed) {
    const f = FEEDS[feed];
    const map = new Map();
    let end = 0;
    let lastTime = 0;
    let kept = [];
    for (let page = 0; page < 5; page++) {
      const rows = await getJson(`${f.klines}&interval=${tf}&limit=1000${end ? `&endTime=${end}` : ""}`, f.rest);
      if (!rows.length) break;
      lastTime = lastTime || rows.at(-1)[0];
      for (const k of rows) {
        const bar = { time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] };
        if (Market.validBar(bar)) map.set(bar.time, bar);
      }
      kept = [...map.values()].filter((c) => c.time === lastTime || Shared.isGoldMarketOpen(c.time)).sort((a, b) => a.time - b.time);
      if (kept.length >= limit || rows.length < 1000) break;
      end = rows[0][0] - 1;
    }
    return kept.slice(-limit);
  }

  function setH1All(h1) {
    state.h1all = h1;
    state.h1 = h1.slice(-300);
    state.h4 = Shared.aggregateH4Ny(h1).slice(-300);
  }

  const shift = (arr) =>
    state.offset ? arr.map((c) => ({ ...c, open: c.open + state.offset, high: c.high + state.offset, low: c.low + state.offset, close: c.close + state.offset })) : arr;
  const feedLabel = () =>
    state.offsetSource ? `${state.feed} → XAU spot (${state.offsetSource})${state.offsetSource === "Swissquote" && Number.isFinite(state.referenceSpread) && Date.now()-state.offsetGoodAt < 60000 ? " · spread $" + state.referenceSpread.toFixed(2) : ""}` : `${state.feed} (đang hiệu chỉnh về XAU)`;

  // ==================== CALIBRATION TO XAU/USD SPOT ====================
  // The Swissquote quote sends no CORS headers: the APK reads it natively, the web version through
  // the /api/spot route of serve.mjs.
  const spotCalls = new Map();
  window.__xauSpotCb = (id, status, body) => {
    const done = spotCalls.get(id);
    spotCalls.delete(id);
    if (done) done(status === 200 ? body : null);
  };
  let webSpotOffUntil = 0;
  async function swissquoteSpot() {
    let body = null;
    if (Native?.spotQuote) {
      const id = `s${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      body = await new Promise((resolve) => {
        spotCalls.set(id, resolve);
        setTimeout(() => window.__xauSpotCb(id, 0, null), 10000);
        Native.spotQuote(id);
      });
    } else if (Date.now() > webSpotOffUntil) {
      const res = await fetch("/api/spot", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (res.ok) body = await res.text();
      else webSpotOffUntil = Date.now() + 10 * 60000; // static hosting: no such route
    }
    return body ? Shared.swissquoteQuote(JSON.parse(body), Date.now() + state.skew) : null;
  }

  // Best spot price right now, or null. Stale quotes are refused, never used.
  async function fetchSpotXau() {
    if (cfg.tdKey) {
      try {
        const res = await fetch(`https://api.twelvedata.com/price?symbol=XAU/USD&apikey=${encodeURIComponent(cfg.tdKey)}`, {
          signal: AbortSignal.timeout(8000)
        });
        const j = await res.json();
        const p = parseFloat(j.price);
        if (p > 1000) return { price: p, source: "TwelveData" };
        if (j.message) toast(`TwelveData: ${j.message}`);
      } catch (_) {}
    }
    try {
      const p = await swissquoteSpot();
      if (p) return { ...p, source: "Swissquote" };
    } catch (_) {}
    try {
      const res = await fetch("https://api.gold-api.com/price/XAU", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const p = Shared.parseGoldApi(await res.json(), Date.now() + state.skew);
      if (p) return { price: p, source: "gold-api" };
    } catch (_) {}
    return null;
  }

  function useSavedOffset() {
    const o = store.get(OFFSET_KEY, null);
    const ok = o && o.feed === state.feed && Date.now() - o.at < 24 * 3600000;
    state.offset = ok ? o.offset : 0;
    state.offsetSource = ok ? `${o.source}, đã lưu` : "";
    state.offsetGoodAt = ok ? o.at : 0;
    state.offsetSamples = [];
    state.offsetAt = 0;
  }
  useSavedOffset();

  // offset = spot - feed, taken at the same moment; median of the last 5 samples removes jitter.
  let offsetBusy = false;
  async function refreshOffset(force = false) {
    const every = cfg.tdKey ? 120000 : 30000; // TwelveData's free plan allows 800 calls a day
    if (!state.rawPrice || !state.rawAt || offsetBusy || (!force && Date.now() - state.offsetAt < every)) return;
    if (!marketOpen()) return; // spot is frozen while gold is closed: keep the last gap
    offsetBusy = true;
    state.offsetAt = Date.now();
    const feed = state.feed;
    const offsetSeq = timeframeRevision;
    const goodBefore = state.offsetGoodAt;
    try {
      const spot = await fetchSpotXau();
      if (feed !== state.feed || offsetSeq !== timeframeRevision) return;
      const raw = state.rawPrice;
      if (spot && Date.now() - state.rawAt < 5000 && Math.abs(spot.price - raw) < raw * 0.015) {
        if (state.offsetSamples[0]?.source !== spot.source) state.offsetSamples = [];
        state.offsetSamples.push({ v: spot.price - raw, source: spot.source });
        if (state.offsetSamples.length > 5) state.offsetSamples.shift();
        const s = state.offsetSamples.map((x) => x.v).sort((a, b) => a - b);
        state.offset = s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
        state.demoQuote = spot.source === "Swissquote" ? {bid:spot.bid,ask:spot.ask,at:spot.at,source:"Swissquote tham chiếu"} : null;
        state.referenceSpread = spot.spread;
        state.offsetSource = spot.source;
        state.offsetGoodAt = Date.now();
        store.set(OFFSET_KEY, { offset: state.offset, source: spot.source, feed, at: Date.now() });
        onTick(raw, false); // repaint the header with the calibrated price
      } else if (feed === "XAUUSDT" && state.indexPrice && (!state.offsetGoodAt || Date.now() - state.offsetGoodAt > 6 * 3600000)) {
        // no spot source at all: Binance's own gold index, within a few $ of spot
        state.offset = state.indexPrice - raw;
        state.offsetSource = "chỉ số Binance, chưa xác nhận spot";
        onTick(raw, false);
      }
    } finally {
      // missed: try again in 15 s, or 3 s while the price was never calibrated (TwelveData: 15 s, quota)
      if (feed === state.feed && state.offsetGoodAt === goodBefore) state.offsetAt = Date.now() - every + (goodBefore || cfg.tdKey ? 15000 : 3000);
      offsetBusy = false;
    }
  }

  // ==================== MARKET DATA ====================
  function setFeed(feed) {
    if (feed === state.feed) return;
    state.feed = feed;
    book.clear();
    for (const tf of TFS) delete frames[tf];
    fc.reset();
    timeframeRevision++;
    state.aiLockUntil = state.lastTickAt = state.lastEvent = 0;
    state.result = state.algoResult = null;
    state.rawPrice = null;
    state.price = null;
    state.rawAt = 0;
    state.indexPrice = null;
    state.lastTradeAt = state.lastWsAt = 0;
    useSavedOffset();
    connectWs();
  }

  // Merge server history without overwriting a more recent WebSocket update.
  function mergeHistory(tf, bars, started) {
    const newer = frames[tf]?.at(-1);
    const merged = bars.slice();
    if (newer?.receivedAt >= started) upsertBar(merged, newer, tf === "1h" ? 1300 : 300);
    frames[tf] = merged;
    if (tf === "1h") {
      setH1All(merged);
      frames["4h"] = state.h4;
    }
    state.ltf = frames[cfg.tf]?.slice(-300) || [];
  }
  let loading = false, lastLoad = 0;
  async function loadData() {
    const seq = ++state.loadSeq;
    loading = true;
    const started = lastLoad = Date.now();
    const tf = cfg.tf;
    const keys = [...new Set(["1h", tf === "4h" ? "1h" : tf])];
    const read = async (feed) => Promise.all(keys.map(async (k) => {
      const bars = await fetchKlines(k, k === "1h" ? 1300 : 300, feed);
      if (bars.length < 60) throw new Error("Chưa đủ nến " + TF_LABEL[k]);
      return [k, bars];
    }));
    try {
      let feed = "XAUUSDT";
      const primary = await read(feed).catch(() => read((feed = "PAXG")));
      if (seq !== state.loadSeq) return;
      setFeed(feed);
      for (const [k, bars] of primary) mergeHistory(k, bars, started);
      if (!state.rawPrice) onTick(state.ltf.at(-1).close, false);
      refreshOffset();
      analyze(true);
      await Promise.all(streamTfs.filter((k) => !keys.includes(k)).map(async (k) => {
        try {
          const bars = await fetchKlines(k, 300, feed);
          if (seq === state.loadSeq && bars.length >= 60) mergeHistory(k, bars, started);
        } catch (_) { /* Leave the unavailable frame empty until the next sync. */ }
      }));
    } catch (err) {
      if (seq !== state.loadSeq) return;
      $("sig-text").textContent = "Lỗi tải dữ liệu";
      setReasons([err.message]);
    } finally {
      if (seq === state.loadSeq) loading = false;
    }
  }

  let retryTimer;
  function connectWs() {
    clearTimeout(retryTimer);
    if (state.ws) {
      state.ws.onclose = null;
      state.ws.close();
    }
    const f = FEEDS[state.feed];
    const host = f.ws[state.wsHost % f.ws.length];
    const tfs = streamTfs;
    const ws = new WebSocket(`${host}/stream?streams=${[...f.streams, ...tfs.map((tf) => `${f.sym}@kline_${tf}`)].join("/")}`);
    state.ws = ws;
    ws.onopen = () => {
      state.wsRetry = 2000;
    };
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      const d = m.data;
      if (!d) return;
      if (state.ws !== ws) return;
      if (d.E && Math.abs(d.E - Date.now()) > 10000) return;
      if (d.E) state.skew = d.E - Date.now();
      if (d.e === "markPriceUpdate") {
        state.indexPrice = +d.i || null;
      } else if (d.e === "aggTrade") {
        if (d.E && (d.E < (state.lastEvent || 0) || d.E < Date.now() - 10000)) return;
        state.lastEvent = d.E;
        state.lastTradeAt = Date.now();
        onTick(+d.p);
      } else if (d.e === "kline") onKline(d.k);
      // best bid/ask (no "e" field): moves many times a second even when nobody trades PAXG,
      // so the price never sits still for long; trades still win when they arrive
      else if (d.b && d.a && Date.now() - (state.lastTradeAt || 0) > 1000) onTick((+d.b + +d.a) / 2);
    };
    ws.onclose = () => {
      if (state.ws !== ws) return;
      state.ws = null;
      state.wsHost++;
      retryTimer = setTimeout(connectWs, state.wsRetry);
      state.wsRetry = Math.min(60000, state.wsRetry * 2);
    };
    ws.onerror = () => ws.close();
  }

  // Put a live bar into a series; true when it opened a new bar
  function upsertBar(arr, bar, max) {
    const last = arr.at(-1);
    if (!last || bar.time < last.time) return false;
    if (bar.time === last.time) {
      arr[arr.length - 1] = bar;
      return false;
    }
    if (!Shared.isGoldMarketOpen(last.time)) arr.pop(); // bar of a closed market: spot never traded it
    arr.push(bar);
    if (arr.length > max) arr.splice(0, arr.length - max);
    return true;
  }

  function onKline(k) {
    if (!k || !streamTfs.includes(k.i)) return;
    const bar = { time: k.t, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, receivedAt: Date.now() };
    if (!Market.validBar(bar) || bar.time > Date.now() + 2000) return;
    const series = frames[k.i] ||= [];
    const last = series.at(-1);
    if (!last) { series.push(bar); return; }
    if (bar.time < last.time) return;
    const gap = bar.time - last.time > TF_MS[k.i];
    const opened = upsertBar(series, bar, k.i === "1h" ? 1300 : 300);
    if (k.i === "1h") {
      if (opened || !state.h1all.length) setH1All(series);
      else {
        upsertBar(state.h1, bar, 300);
        const b = state.h4.at(-1);
        if (b?.time === Shared.h4StartNy(bar.time)) {
          b.high = Math.max(b.high, bar.high);
          b.low = Math.min(b.low, bar.low);
          b.close = bar.close;
        }
      }
      frames["4h"] = state.h4;
    }
    if (k.i === cfg.tf || (cfg.tf === "4h" && k.i === "1h")) state.ltf = frames[cfg.tf].slice(-300);
    if (gap && !loading && Date.now() - lastLoad > 10000) loadData();
    if (opened && (k.i === cfg.tf || k.i === "1h")) analyze(false);
  }

  // ==================== LIVE PRICE ====================
  const demo = XauDemo.mount($("study-demo"), {
    read: () => store.get(XauDemo.key,null),
    write: value => localStorage.setItem(XauDemo.key, JSON.stringify(value)),
    feed: () => state.feed,
    settings: () => [cfg.cost,cfg.one,cfg.maxLoss,cfg.smc,false,cfg.slm,...(cfg.paSmc?["PA+SMC"]:[])],
    eligible: () => cfg.tf === "5m" && cfg.autolog
  });
  let priceFrame = 0;
  function onTick(raw, live = true, transport = "WS") {
    if (!(raw > 100) || !Number.isFinite(raw)) return;
    const prev = state.price;
    state.rawPrice = raw;
    if (live) state.rawAt = Date.now();
    state.price = raw + state.offset;
    if (live) {
      state.transport = transport;
      if (transport === "WS") state.lastWsAt = Date.now();
      state.lastTickAt = Date.now();
      state.tickCount++;
    }
    if (!priceFrame) {
      priceFrame = requestAnimationFrame(() => {
        priceFrame = 0;
        const el = $("price");
        el.textContent = fmt(state.price);
        if (prev && state.price !== prev) {
          el.classList.toggle("up", state.price > prev);
          el.classList.toggle("down", state.price < prev);
        }
        $("feed").textContent = feedLabel();
        updateLimitDistances();
      });
    }
    // Weekend moves of the Binance contracts do not exist for XAUUSD: trades are only scored while gold trades
    if (live && marketOpen() && calibrated()) {
      book.tick(state.price, state.price);
      demo.tick(state.price,state.price,Date.now());
      journalTick(state.price, state.price, Date.now());
    }
    if (live) refreshOffset();
  }

  // ==================== ANALYSIS ====================
  const calibrated = () => !!state.offsetSource && Date.now() - state.offsetGoodAt < 900000;
  const fresh = () => marketOpen() && calibrated() && state.lastTickAt > 0 && Date.now() - state.lastTickAt < 10000;
  function synchronized() {
    const now = Date.now();
    return fresh() && Market.current(state.ltf, cfg.tf, now) && Market.current(state.h4, "4h", now) &&
      (!needH1() || Market.current(state.h1, "1h", now));
  }
  function drawBoard() {
    const el = $("mx-board");
    const html = book.html(cfg.tf, state.journal, fresh(), Date.now(), cfg.cost);
    if (el._lastHtml !== html) { el.innerHTML = html; el._lastHtml = html; }
  }
  function analyze(force) {
    if (state.ltf.length < 60 || state.h4.length < 25) {
      $("v-analysis").classList.add("syncing");
      state.result = state.algoResult = null;
      drawBoard();
      return;
    }
    if (!synchronized()) {
      $("sig-text").textContent = !marketOpen() ? "Thị trường đóng cửa" : fresh() ? "Đang đồng bộ nến" : "Đang xác nhận giá";
      $("sig").className = "card signal";
      state.result = state.algoResult = null;
      $("v-analysis").classList.add("syncing");
      fc.reset();
      drawBoard();
      return;
    }
    $("v-analysis").classList.remove("syncing");
    if (!force && Date.now() < state.aiLockUntil && state.algoResult?.frame?.openTime === state.ltf.at(-1).time) {
      drawBoard();
      return;
    }
    state.aiLockUntil = 0;
    state.lastAnalyzedAt = Date.now();
    const ltf = shift(state.ltf);
    const res = Engine.analyzeMarket({
      ltfCandles: ltf,
      h4Candles: cfg.tf === "4h" ? ltf : shift(state.h4),
      h1Candles: needH1() && state.h1 ? shift(state.h1) : null,
      livePrice: state.price ?? ltf.at(-1).close,
      interval: cfg.tf,
      slMultiplier: cfg.slm,
      paOpts: {requireSmc: !!cfg.paSmc}, useSmcFilter: cfg.smc,
      useNewsFilter: false,
      newsInfo: NEWS,
      nowMs: Date.now(),
      feedSource: feedLabel(),
      h4Source: feedLabel()
    });
    const now = Date.now();
    const all = Object.fromEntries(Object.entries(frames).map(([k, bars]) => [k, shift(bars.slice(-300))]));
    book.refresh(all, cfg.tf, res.livePrice, state.feed, now, { useNewsFilter: false, paOpts: {requireSmc: !!cfg.paSmc}, useSmcFilter: cfg.smc });
    book.put(cfg.tf, res, res.livePrice, state.feed, now);
    state.algoResult = res;
    render(res);
    drawBoard();
    if (marketOpen()) fc.sync();
  }

  const fc = Forecast.createView({
    active: () => state.algoResult?.frame && { ...state.algoResult.frame, feed: state.feed },
    request: Forecast.createService((path) => getJson(path, path.startsWith("/fapi/") ? FEEDS.XAUUSDT.rest : REST_HOSTS)),
    mini: $("fc-mini"), text: $("fc-mini-txt"), panel: $("fc-body"),
    visible: () => $("v-forecast").classList.contains("on"), label: (tf) => TF_LABEL[tf]
  });

  function setReasons(list) {
    const ul = $("reasons");
    ul.textContent = "";
    for (const r of list) {
      const li = document.createElement("li");
      li.textContent = r;
      ul.appendChild(li);
    }
    const note = document.createElement("li");
    note.className = "note";
    note.textContent = BT_NOTES[cfg.tf] || "";
    ul.appendChild(note);
  }

  const LABELS = {
    BUY: "BUY MARKET",
    SELL: "SELL MARKET",
    BUY_STOP: "BUY STOP",
    SELL_STOP: "SELL STOP",
    BUY_LIMIT: "BUY LIMIT",
    SELL_LIMIT: "SELL LIMIT",
    NEWS_WAIT: "⛔ Tạm ngưng: tin đỏ"
  };

  function render(res) {
    state.result = res;
    const isAi = String(res.source).startsWith("GEMINI");
    const closed = !marketOpen();

    $("kz").textContent = res.killzone.label.replace(/^\S+\s+/, "");
    $("mx-tf").textContent = TF_LABEL[cfg.tf];
    Market.chart($("mx-trace"), res.frame?.prices, state.price || res.livePrice, cfg.tf);
    $("kz").className = `pill${res.killzone.isKillzone ? " hot" : ""}`;

    const card = $("sig");
    const side = res.signal.startsWith("BUY") ? "buy" : res.signal.startsWith("SELL") ? "sell" : res.signal.toLowerCase();
    card.className = `card signal ${closed ? "" : side}`;
    $("sig-text").textContent = closed
      ? "💤 Thị trường vàng đóng cửa"
      : (isAi ? "✨ " : "") +
        (LABELS[res.signal] || (res.pa && !res.pa.bias ? "Chờ · H4/H1 lệch pha" : `Chờ mẫu nến (nghiêng ${res.activeSide})`));
    const isPa = String(res.source).startsWith("PA");
    $("conf").textContent = `${isAi ? "AI" : isPa ? "PA" : "SMC"} · ${res.confidence}/100`;
    $("pattern").textContent = res.setup.pattern ? res.setup.pattern.name : isPa ? `Chờ xác nhận từ nến ${TF_LABEL[cfg.tf]} đã đóng` : "";
    // Discipline: daily loss limit / one trade at a time (manual 📌 Lưu still works)
    const gate = Shared.signalGate(state.journal, res, TF_LABEL[cfg.tf], { cost: cfg.cost, maxLossPerDay: cfg.maxLoss, oneAtATime: cfg.one });
    const gated = !closed && gate.blocked && isTradable(res.signal);
    const tracking = gated && gate.code === "TRACKING";
    if (tracking) {
      $("sig-text").textContent = LABELS[res.signal] + " · " + gate.status;
    } else if (gated) {
      card.className = "card signal";
      $("sig-text").textContent = gate.code === "COST" ? "Chờ · chi phí cao" : gate.code === "DAY_STOP" ? "⛔ Nghỉ · đủ lệnh thua hôm nay" : gate.code === "HAS_OPEN" ? `Đang có lệnh · bỏ qua ${LABELS[res.signal]}` : "Chờ tín hiệu mới";
    }
    setReasons(gated ? [gate.reason, ...(res.reasons || [])] : res.reasons || []);

    const active = isTradable(res.signal) && !closed && (!gated || tracking);
    const key = cfg.tf + (active ? res.signal : "WAIT");
    if ($("levels-fold").dataset.key !== key) {
      $("levels-fold").open = active;
      $("levels-fold").dataset.key = key;
      $("levels-label").textContent = active ? "Giá vào và mục tiêu" : "Mức tham khảo";
    }
    const { entry, sl, tp1, tp2, pips } = res.setup;
    $("entry-l").textContent = res.signal.endsWith("_STOP")
      ? `Entry ${res.activeSide} STOP (hủy sau 2 nến)`
      : res.signal.includes("LIMIT")
        ? "Entry limit"
        : isTradable(res.signal)
          ? "Entry (market)"
          : "Entry (tham khảo)";
    $("entry").textContent = fmt(entry);
    $("sl").innerHTML = `${fmt(sl)}<small>−${Number(pips)}p · $${fmt(res.setup.slUsd, 1)}</small>`;
    $("tp1-rr").textContent = Shared.rrText(entry, sl, tp1);
    $("tp2-rr").textContent = Shared.rrText(entry, sl, tp2);
    $("tp1").innerHTML = `${fmt(tp1)}<small>+${Math.round(Math.abs(tp1 - entry) * 10)}p</small>`;
    $("tp2").innerHTML = `${fmt(tp2)}<small>+${Math.round(Math.abs(tp2 - entry) * 10)}p</small>`;

    const bias = (el, dir, b, label) => {
      el.textContent = label || "--";
      el.className = dir ? (dir === "UP" ? "bull" : dir === "DOWN" ? "bear" : "flat") : b === "BULLISH" ? "bull" : "bear";
    };
    bias($("h4"), res.mtf.h4Dir, res.mtf.h4Bias, res.mtf.h4Short || res.mtf.h4Label);
    bias($("h1"), res.mtf.h1Dir || "RANGE", null, res.mtf.h1Short || "--");
    $("h1").parentElement.style.display = needH1() ? "" : "none";
    bias($("ltf"), res.mtf.ltfDir, res.mtf.ltfBias, res.mtf.ltfShort || res.mtf.ltfLabel);
    $("ltf-name").textContent = TF_LABEL[cfg.tf];
    const zone = (z) => (z ? `${fmt(z.bottom, 1)}-${fmt(z.top, 1)}` : "Trống");
    $("poi").textContent = res.smc.poiStatus;
    $("bob").textContent = zone(res.smc.nearestBullOB);
    $("beob").textContent = zone(res.smc.nearestBearOB);
    $("bfvg").textContent = zone(res.smc.nearestBullFVG);
    $("befvg").textContent = zone(res.smc.nearestBearFVG);
    $("asian").textContent = res.asianRange ? `${fmt(res.asianRange.low, 0)}-${fmt(res.asianRange.high, 0)}` : "--";
    $("sweep").textContent = res.sweep?.label || "--";
    $("updated").textContent = `Cập nhật ${new Date().toLocaleTimeString("vi-VN")} · ${res.feedSource}`;
    updateLot();
    renderLimits(res);
    renderDetail(res);

    if (closed || !synchronized()) return;
    if (isTradable(res.signal) && !gated && res.confidence >= 66) {
      const key = `${res.signal}_${cfg.tf}_${Math.round(entry)}`;
      if (shouldAlert(key, 180000)) {
        alertUser(res.activeSide === "BUY" ? "buy" : "sell", `${LABELS[res.signal]} ${TF_LABEL[cfg.tf]}`, `Entry ${fmt(entry)} · SL ${fmt(sl)} · TP1 ${fmt(tp1)} · TP2 ${fmt(tp2)}`);
        if (state.offsetSource) zaloAuto(signalText(res)); // never send uncalibrated levels
      }
    }
    // Uncalibrated levels can sit several $ off XAUUSD: show the signal but do not log it
    if (cfg.autolog && !gated && state.offsetSource) recordTrade(res, false);
  }

  // One cooldown per alert key: a market signal and a limit touch must not reset each other
  const alertTimes = new Map();
  function shouldAlert(key, cooldown) {
    const now = Date.now();
    if (now - (alertTimes.get(key) || 0) < cooldown) return false;
    alertTimes.set(key, now);
    if (alertTimes.size > 50) alertTimes.delete(alertTimes.keys().next().value);
    return true;
  }

  // Lot of each half of the position
  function lotFor(slUsd) {
    return Shared.splitLots(cfg.cap, cfg.risk, slUsd).each.toFixed(2);
  }

  // ---- pending orders at support / resistance ----
  function renderLimits(res) {
    $("limit-bt").textContent = LIMIT_BT_NOTES[cfg.tf] || LIMIT_BT_NOTES.default;
    const plans = res.limitPlans || [];
    const list = $("limits");
    if (!plans.length) {
      list.innerHTML = '<p class="muted small empty">Chưa có vùng hỗ trợ / kháng cự phù hợp trong tầm 0.3-5 ATR.</p>';
      return;
    }
    const html = plans
      .map((p, i) => {
        const z = p.zone;
        const buy = p.side === "BUY";
        return `<div class="lc ${buy ? "buy" : "sell"} g${p.grade}">
          <div class="lc-head"><b class="lc-side">${buy ? "BUY LIMIT" : "SELL LIMIT"}</b><span class="lc-grade g${p.grade}">${GRADE_TXT[p.grade]}</span><span class="lc-dist num" data-entry="${p.entry}">—</span></div>
          <div class="lc-zone">${buy ? "Hỗ trợ" : "Kháng cự"} <span class="num">${fmt(z.low, 1)}-${fmt(z.high, 1)}</span> <span class="stars">${stars(z.stars)}</span></div>
          <div class="muted small">${esc(z.labels.join(" · "))}${z.touches ? ` · ${z.touches} lần bật lại` : ""}</div>
          <div class="lc-grid num">
            <div><small>Entry</small><b>${fmt(p.entry)}</b></div>
            <div><small>SL −${p.pips}p</small><b class="bear">${fmt(p.sl)}</b></div>
            <div><small>TP1 ${Shared.rrText(p.entry, p.sl, p.tp1)}</small><b class="bull">${fmt(p.tp1)}</b></div>
            <div><small>TP2 ${Shared.rrText(p.entry, p.sl, p.tp2)}</small><b class="bull">${fmt(p.tp2)}</b></div>
          </div>
          <ul class="lc-notes">${p.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
          <div class="lc-foot"><span class="muted small">~${p.validHours}h · 2 × ${lotFor(p.slUsd)} lot · ${esc(p.invalidation)}</span>
            <span class="lc-btns"><button class="btn" data-act="save" data-idx="${i}">📌 Lưu</button><button class="btn" data-act="copy" data-idx="${i}">Copy</button><button class="btn zalo" data-act="zalo" data-idx="${i}">Zalo</button></span></div>
        </div>`;
      })
      .join("");
    if (list._html !== html || !list.querySelector(".lc")) {
      list.innerHTML = html;
      list._html = html;
    }
    updateLimitDistances();
  }

  function updateLimitDistances() {
    const res = state.result;
    if (!res || !state.price) return;
    const atr = res.mtf?.ltfAtr || 5;
    document.querySelectorAll("#limits .lc-dist").forEach((el) => {
      const plan = res.limitPlans?.find((p) => p.entry === Number(el.dataset.entry));
      const allowed = !Shared.watchOnly(plan,cfg.tf) && !Shared.costBlocked(plan || {}, cfg.cost) && Market.usable(plan, state.price) && synchronized();
      const saved = plan && Shared.hasOpenLimitPlan(state.journal, plan, cfg.tf);
      const card = el.closest(".lc");
      card.querySelectorAll("button").forEach((b) => {
        b.disabled = !allowed || (saved && b.dataset.act === "save");
        if (b.dataset.act === "save") b.textContent = saved ? "Đã lưu" : "Lưu";
      });
      if (!allowed) { el.textContent = Shared.watchOnly(plan,cfg.tf) ? "Chỉ theo dõi" : plan?.touched ? "Đã chạm" : "Tạm dừng"; return; }
      const d = Math.abs(state.price - Number(el.dataset.entry));
      el.textContent = d < 0.15 * atr ? "⚡ đang chạm" : `cách $${d.toFixed(1)}`;
      el.classList.toggle("near", d < 0.5 * atr);
    });
    if (!synchronized()) return;
    for (const p of res.limitPlans || []) {
      if (Shared.watchOnly(p,cfg.tf) || Shared.costBlocked(p, cfg.cost) || !Market.usable(p, state.price) || Shared.hasOpenLimitPlan(state.journal, p, cfg.tf)) continue;
      if (p.grade === "C" || Math.abs(state.price - p.entry) >= 0.15 * atr) continue;
      const key = `LIMIT_${p.side}_${p.entry.toFixed(1)}`;
      if (!shouldAlert(key, 600000)) continue;
      alertUser(p.side === "BUY" ? "buy" : "sell", `Giá chạm vùng ${p.signal.replace("_", " ")} ${TF_LABEL[cfg.tf]}`, `Hạng ${p.grade} · Entry ${fmt(p.entry)} · SL ${fmt(p.sl)} · TP1 ${fmt(p.tp1)} · TP2 ${fmt(p.tp2)}`);
      if (state.offsetSource) zaloAuto(`⚡ Giá chạm vùng ${p.side === "BUY" ? "hỗ trợ" : "kháng cự"}: chờ mẫu nến ${p.side === "BUY" ? "tăng" : "giảm"} đóng cửa rồi mới vào (app sẽ báo ${p.side} STOP)\n${limitText(p)}`);
    }
  }

  function recordLimit(p) {
    const tf = TF_LABEL[cfg.tf];
    if (Shared.watchOnly(p,cfg.tf) || Shared.costBlocked(p, cfg.cost) || !synchronized() || p.tf !== cfg.tf || !Market.usable(p, state.price) || Shared.hasOpenLimitPlan(state.journal, p, tf)) return false;
    state.journal.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      expiresAt: p.expiresAt,
      createdPrice: +(state.price || p.entry).toFixed(2),
      approachedEntry: false,
      tf,
      signal: p.signal,
      side: p.side,
      source: `S/R ${p.grade}`,
      entry: +p.entry.toFixed(2),
      sl: +p.sl.toFixed(2),
      tp1: +p.tp1.toFixed(2),
      tp2: +p.tp2.toFixed(2),
      status: "PENDING",
      hitTp1: false,
      rMultiple: 0,
      px: 2 // price feed generation (2 = XAUUSDT, time-checked calibration)
    });
    persistJournal();
    return true;
  }

  // ---- detailed analysis ----
  function renderDetail(res) {
    const a = res.analysis;
    if (!a) return;
    $("verdict").innerHTML = `<b>Kết luận:</b> ${esc(a.verdict)}`;
    const lv = res.levels || { supports: [], resistances: [] };
    const row = (z, kind) => `<div class="ld ${kind}"><span class="num ld-r">${fmt(z.low, 1)}-${fmt(z.high, 1)}</span><span class="stars">${stars(z.stars)}</span><span class="ld-src">${esc(z.labels.slice(0, 2).join(" · "))}</span><span class="num ld-d">${kind === "inside" ? "tại đây" : `${kind === "res" ? "+" : "−"}${fmt(z.dist, 1)}`}</span></div>`;
    $("ladder").innerHTML =
      (lv.resistances.slice(0, 4).reverse().map((z) => row(z, "res")).join("") || '<p class="muted small empty">Không có kháng cự gần</p>') +
      `<div class="ld-now"><span>Giá hiện tại</span><b class="num">${fmt(res.livePrice)}</b></div>` +
      (lv.inside ? row(lv.inside, "inside") : "") +
      (lv.supports.slice(0, 4).map((z) => row(z, "sup")).join("") || '<p class="muted small empty">Không có hỗ trợ gần</p>');
    $("scenarios").innerHTML = a.scenarios.map((sc) => `<div class="scn ${sc.tone}"><b>${esc(sc.title)}</b><p>${esc(sc.text)}</p></div>`).join("");
    const tone = (t) => (t === "bull" ? " bull" : t === "bear" ? " bear" : t === "warn" || t === "hot" ? " hot" : "");
    const sc = a.score;
    const part = (p) => `<div class="sp"><span>${esc(p.label)}</span><b class="${p.side === "BUY" ? "bull" : "bear"}">${p.side === "BUY" ? "+" : "−"}${fmt(p.pts, 1)}</b></div>`;
    const expanded = [...$("sections").querySelectorAll("details")].map((el) => el.open);
    $("sections").innerHTML =
      a.sections
        .map((sec) => `<details class="sec"><summary>${esc(sec.title)}</summary>${sec.items.map((it) => `<div class="kv"><span class="muted">${esc(it.k)}</span><span class="${tone(it.tone)}">${esc(it.v)}</span></div>`).join("")}</details>`)
        .join("") +
      `<details class="sec"><summary>${sc.mode === "pa" ? "Điểm Price Action (H4 + H1 cùng chiều, mẫu nến tại vùng giá, SL ≤ $10)" : `Điểm từng phe (cần ≥ ${sc.threshold}, chênh ≥ ${sc.minGap})`}</summary><div class="sp-cols">` +
      `<div><b class="bull">MUA ${fmt(sc.bull, 1)}</b>${sc.parts.filter((p) => p.side === "BUY").map(part).join("")}</div>` +
      `<div><b class="bear">BÁN ${fmt(sc.bear, 1)}</b>${sc.parts.filter((p) => p.side === "SELL").map(part).join("")}</div></div></details>`;
    $("sections").querySelectorAll("details").forEach((el, i) => { el.open = !!expanded[i]; });
  }

  function updateLot() {
    const riskMoney = (cfg.cap * cfg.risk) / 100;
    $("risk-usd").textContent = `Rủi ro: $${fmt(riskMoney)}`;
    if (!state.result) return;
    const lots = Shared.splitLots(cfg.cap, cfg.risk, state.result.setup.slUsd);
    $("lot").textContent = `2 × ${lots.each.toFixed(2)} lot${lots.overRisk ? " ⚠️" : ""}`;
    $("lot").title = lots.overRisk ? `Lot tối thiểu: rủi ro thực tế $${fmt(lots.realRisk)}` : `Rủi ro thực tế $${fmt(lots.realRisk)}`;
    $("lot1").textContent = $("lot2").textContent = `${lots.each.toFixed(2)} lot`;
  }

  // ---- message text (Copy / Zalo) ----
  window.__xauMt5Levels = () => {
    const r=state.result;
    if(!r || navigator.onLine===false || !synchronized() || r.frame?.tf!==cfg.tf || r.frame.openTime!==state.ltf.at(-1)?.time ||
       !isTradable(r.signal) || r.confidence<66 || r.news?.isDanger) return "";
    const s=r.setup;
    const gate=Shared.signalGate(state.journal,r,TF_LABEL[cfg.tf],{cost:cfg.cost,oneAtATime:cfg.one,maxLossPerDay:cfg.maxLoss});
    if(gate.blocked && !(gate.code==="TRACKING" && gate.tradeStatus==="PENDING"))return "";
    if(Shared.costBlocked(s,cfg.cost) || (s.expiresAt && Date.now()>=s.expiresAt) || s.triggered ||
       (r.signal.endsWith("_STOP") && (book.get(cfg.tf)?.triggered || (r.activeSide==="BUY"?state.price>=s.entry:state.price<=s.entry)))) return "";
    return ["XAUUSD "+TF_LABEL[cfg.tf]+" "+r.signal,"Entry "+fmt(s.entry),"SL "+fmt(s.sl),
      "TP1 "+fmt(s.tp1),"TP2 "+fmt(s.tp2)].join("\n");
  };
  function signalText(r) {
    if (!synchronized() || Shared.costBlocked(r.setup, cfg.cost)) return "Tạm dừng · kiểm tra dữ liệu và chi phí khứ hồi";
    const s = r.setup;
    const tradable = isTradable(r.signal);
    const isStop = r.signal.endsWith("_STOP");
    const extra = [];
    if (s.pattern) extra.push(`Mẫu nến: ${s.pattern.name}`);
    if (isStop) extra.push(`Chỉ khớp khi giá phá ${r.activeSide === "BUY" ? "đỉnh" : "đáy"} nến tín hiệu · hủy nếu 2 nến không khớp`);
    return Shared.orderText({
      side: r.activeSide,
      kind: isStop ? "STOP" : tradable ? "MARKET" : "(CHỜ XÁC NHẬN)",
      tf: TF_LABEL[cfg.tf],
      entry: s.entry,
      sl: s.sl,
      tp1: s.tp1,
      tp2: s.tp2,
      pips: s.pips,
      lots: Shared.splitLots(cfg.cap, cfg.risk, s.slUsd),
      head: `${r.confidence}/100`,
      extra: [
        ...extra,
        `H4 ${r.mtf.h4Short || r.mtf.h4Label}${r.mtf.h1Short ? ` · H1 ${r.mtf.h1Short}` : ""} · ${TF_LABEL[cfg.tf]} ${r.mtf.ltfShort || r.mtf.ltfLabel}`,
        `${r.killzone.label} · ${String(r.source).startsWith("GEMINI") ? "AI" : String(r.source).startsWith("PA") ? "Price Action" : "SMC"} · ${r.feedSource}`
      ]
    });
  }

  function limitText(p) {
    const z = p.zone;
    return Shared.orderText({
      side: p.side,
      kind: "LIMIT",
      tf: TF_LABEL[cfg.tf],
      entry: p.entry,
      sl: p.sl,
      tp1: p.tp1,
      tp2: p.tp2,
      pips: p.pips,
      lots: Shared.splitLots(cfg.cap, cfg.risk, p.slUsd),
      head: `Hạng ${p.grade}`,
      extra: [`Vùng ${p.side === "BUY" ? "hỗ trợ" : "kháng cự"} ${fmt(z.low, 1)}-${fmt(z.high, 1)} (${z.labels.join(", ")})`, `Hiệu lực ~${p.validHours}h · ${p.invalidation}`]
    });
  }

  // ---- Zalo ----
  // The Bot API sends no CORS headers: the APK calls it natively (window.XauNative.zaloApi).
  const zaloCalls = new Map();
  window.__xauZaloCb = (id, status, body) => {
    const cb = zaloCalls.get(id);
    zaloCalls.delete(id);
    cb?.({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body) });
  };
  function zaloFetch(url, opts) {
    const m = url.match(/\/bot([^/]+)\/(\w+)$/);
    if (Native?.zaloApi && m) {
      return new Promise((resolve) => {
        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        zaloCalls.set(id, resolve);
        Native.zaloApi(id, decodeURIComponent(m[1]), m[2], opts.body || "{}");
      });
    }
    // Plain browser: the message can be sent but the answer cannot be read
    if (m?.[2] === "sendMessage") {
      const b = JSON.parse(opts.body);
      return fetch(url, { method: "POST", mode: "no-cors", body: new URLSearchParams({ chat_id: b.chat_id, text: b.text }) }).then(() => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: {} })
      }));
    }
    return Promise.reject(new Error("Lấy chat ID chỉ chạy trong app APK (hoặc extension trên máy tính)."));
  }
  const zaloReady = () => cfg.zlToken && cfg.zlChat;
  const zaloSend = (text, token = cfg.zlToken, chatId = cfg.zlChat) => Zalo.sendMessage({ token, chatId, text, fetchImpl: zaloFetch });
  function zaloAuto(text) {
    if (cfg.zlAuto && zaloReady()) zaloSend(text).catch((e) => toast(`Gửi Zalo lỗi: ${e.message}`));
  }

  async function shareZalo(text) {
    if (zaloReady()) {
      try {
        await zaloSend(text);
        toast("Đã gửi qua Zalo Bot");
      } catch (e) {
        toast(e.message);
      }
      return;
    }
    if (Native?.shareText) return Native.shareText(text);
    if (navigator.share) return navigator.share({ text }).catch(() => {});
    toast((await copyText(text)) ? "Đã copy, dán vào Zalo" : "Không copy được");
  }

  // ==================== JOURNAL (same rules as the extension) ====================
  function persistJournal() {
    state.journal = state.journal.slice(0, 200);
    store.set("xau_m_journal", state.journal);
    renderJournal();
  }

  function recordTrade(res, manual) {
    const actionable = ACTIONABLE.includes(res.signal);
    if (!manual && (!actionable || res.confidence < 66)) return false;
    const tf = TF_LABEL[cfg.tf];
    const s = res.setup;
    if (manual && actionable && (Shared.signalGate(state.journal, res, tf, { cost: cfg.cost, maxLossPerDay: cfg.maxLoss, oneAtATime: cfg.one }).blocked ||
        (res.signal.endsWith("_STOP") && book.get(cfg.tf)?.triggered))) return false;
    state.journal.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      createdPrice: +(state.price || s.entry).toFixed(2),
      approachedEntry: false,
      tf,
      signal: actionable ? res.signal : `${res.activeSide}_MANUAL`,
      side: res.activeSide,
      source: String(res.source).startsWith("GEMINI") ? "AI" : String(res.source).startsWith("PA") ? "PA" : "SMC",
      costUsd: cfg.cost,
      autoStrategy: manual ? null : res.source,
      entry: +s.entry.toFixed(2),
      sl: +s.sl.toFixed(2),
      tp1: +s.tp1.toFixed(2),
      tp2: +s.tp2.toFixed(2),
      status: res.signal.includes("LIMIT") || res.signal.endsWith("_STOP") ? "PENDING" : "ACTIVE",
      ...(res.signal.endsWith("_STOP") ? { entryType: "STOP", expiresAt: s.expiresAt, maxTp: 20 } : {}),
      pattern: s.pattern?.name || null,
      hitTp1: false,
      rMultiple: 0,
      px: 2 // price feed generation (2 = XAUUSDT, time-checked calibration)
    });
    if (!manual) demo.add(state.journal[0],res.frame?.openTime,state.demoQuote);
    persistJournal();
    return true;
  }

  function stepJournal(hi, lo, now) {
    let changed = false;
    for (const t of state.journal) {
      const ev = Shared.stepTrade(t, { hi, lo, now });
      if (!ev) continue;
      changed = true;
      if (ev === "FILL") alertUser(t.side === "BUY" ? "buy" : "sell", `${t.signal.replace("_", " ")} ${t.tf}: đã khớp`, `Entry ${t.entry} · SL ${t.sl} · TP1 ${t.tp1} · TP2 ${t.tp2 ?? "—"}`);
      if (ev === "TP1" || ev === "TP2") alertUser("win", `${t.side} ${t.tf}: ${ev}`, `Entry ${t.entry} → ${ev === "TP2" ? t.tp2 : t.tp1}`);
      if (ev === "SL") alertUser("loss", `${t.side} ${t.tf}: chạm SL`, `Entry ${t.entry} · SL ${t.sl}`);
      if (ev !== "CANCEL") zaloAuto(Shared.eventText(t, ev));
    }
    if (changed) persistJournal();
    state.checkedAt = now;
    if (now - state.checkedSavedAt > 20000) {
      state.checkedSavedAt = now;
      store.set("xau_m_checked", now);
    }
  }

  const journalTick = Market.journalStream({
    trades: () => state.journal, lastChecked: () => state.checkedAt, apply: stepJournal, persist: persistJournal,
    history: async () => {
      const feed = state.feed;
      const bars = await fetchKlines("1m", 1000, feed);
      return feed === state.feed && calibrated() ? shift(bars) : [];
    }
  });

  const BADGES = {
    PENDING: ["Chờ khớp", ""],
    ACTIVE: ["Đang chạy", "run"],
    RUN_TP2: ["L1 ăn TP1 · L2 chạy", "run"],
    TP1_BE: ["L1 ăn TP1 · L2 hòa", "win"],
    TP2: ["Ăn cả TP1 + TP2", "win"],
    SL: ["SL -1R", "loss"],
    CANCELLED: ["Hủy", ""]
  };

  function renderJournal() {
    const st = Shared.journalStats(state.journal);
    $("m5-stats").textContent = Shared.m5Summary(state.journal);
    $("st-total").textContent = `${st.closed}/${st.total}`;
    $("st-wr1").textContent = `${Math.round(st.winRate1 * 100)}%`;
    $("st-wr2").textContent = `${Math.round(st.winRate2 * 100)}%`;
    const r = $("st-r");
    r.textContent = `${st.netR >= 0 ? "+" : ""}${st.netR.toFixed(1)}R`;
    r.className = `num ${st.netR > 0 ? "up" : st.netR < 0 ? "down" : ""}`;
    const dayGate = Shared.riskGate(state.journal, { maxLossPerDay: cfg.maxLoss });
    $("day-loss").textContent =
      cfg.maxLoss > 0 ? `Hôm nay thua ${dayGate.losses}/${cfg.maxLoss}${dayGate.blocked ? " → nghỉ" : ""}` : `Hôm nay thua ${dayGate.losses}`;

    const list = $("journal");
    list.textContent = "";
    if (!state.journal.length) {
      list.innerHTML = '<p class="muted small" style="text-align:center">Chưa có kèo nào.</p>';
      return;
    }
    for (const t of state.journal.slice(0, 50)) {
      const [txt, cls] = BADGES[t.status] || [t.status, ""];
      const div = document.createElement("div");
      div.className = "trade";
      const top = document.createElement("div");
      top.className = "t1";
      const name = document.createElement("span");
      name.className = t.side === "BUY" ? "bull" : "bear";
      name.textContent = `${t.signal} · ${t.tf} · ${t.source}`;
      const badge = document.createElement("span");
      badge.className = `badge ${cls}`;
      badge.textContent = txt + (t.gapUnverified || t.oldPrice ? " ⚠" : "");
      if (t.oldPrice) badge.title = "Kèo tạo ở bản cũ: mức giá có thể lệch so với biểu đồ";
      if (t.gapUnverified) badge.title = "Thiếu dữ liệu trong một phần thời gian theo dõi";
      top.append(name, badge);
      const sub = document.createElement("div");
      sub.className = "muted num";
      sub.textContent = `E ${t.entry} · SL ${t.sl} · TP ${t.tp1}/${t.tp2} · ${new Date(t.createdAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`;
      div.append(top, sub);
      list.appendChild(div);
    }
  }

  // ==================== ALERTS ====================
  let audioCtx = null;
  function unlockAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch (_) {}
  }
  function chime(kind) {
    if (!audioCtx) return;
    const notes = kind === "win" ? [523, 659, 784, 1047] : kind === "loss" ? [440, 330] : kind === "sell" ? [659, 523] : [784, 1047];
    const now = audioCtx.currentTime;
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.001, now + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.25);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + i * 0.12);
      o.stop(now + i * 0.12 + 0.26);
    });
  }
  async function alertUser(kind, title, body) {
    if (cfg.sound) {
      try {
        chime(kind);
        const pattern = kind === "loss" ? [350] : [120, 60, 120];
        if (Native) Native.vibrate(JSON.stringify(pattern));
        else navigator.vibrate?.(pattern);
      } catch (_) {}
    }
    toast(`${title} · ${body}`);
    if (Native) {
      try {
        Native.notify(`XAU Pro: ${title}`, body);
      } catch (_) {}
      return;
    }
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) reg.showNotification(`XAU Pro: ${title}`, { body, icon: "icons/icon-192.png", tag: "xau", renotify: true });
      else new Notification(`XAU Pro: ${title}`, { body });
    } catch (_) {}
  }

  let wakeLock = null;
  async function applyWake() {
    if (Native) {
      try {
        Native.keepScreenOn(!!cfg.wake);
        Native.setBackground(!!cfg.bg);
      } catch (_) {}
      return;
    }
    try {
      if (cfg.wake && "wakeLock" in navigator && document.visibilityState === "visible") {
        if (!wakeLock) {
          wakeLock = await navigator.wakeLock.request("screen");
          wakeLock.addEventListener("release", () => (wakeLock = null));
        }
      } else if (wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (_) {}
  }

  // ==================== FEED HEALTH ====================
  function renderHealth() {
    const box = $("warn");
    let level = "ok";
    let text = "";
    const age = state.lastTickAt ? Math.floor((Date.now() - state.lastTickAt) / 1000) : null;
    $("quote-age").textContent = !marketOpen() ? "Đóng cửa" : age == null ? "Đang kết nối" : (age >= 10 ? "Trễ" : state.transport) + " · " + age + "s";
    if (!marketOpen()) {
      level = "closed";
      text = "💤 Thị trường vàng đóng cửa. Giá Binance vẫn chạy cuối tuần nhưng app không chấm kèo và không báo tín hiệu.";
    } else if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
      level = "warn";
      text = "Đang nối lại WebSocket. Tạm dùng giá REST nếu có.";
    } else if (state.lastTickAt && Date.now() - state.lastTickAt >= 10000) {
      level = "warn";
      text = `⚠️ ${Math.round((Date.now() - state.lastTickAt) / 1000)}s chưa có giá mới.`;
    } else if (state.rawPrice && Date.now() - state.offsetGoodAt > 15 * 60000) {
      level = "warn";
      text = "⚠️ Chưa lấy được giá XAU spot mới để hiệu chỉnh: giá có thể lệch vài $ so với biểu đồ. Đối chiếu trước khi đặt lệnh.";
    }
    box.className = `warnbox ${level}`;
    box.textContent = text;
    $("dot").className = `dot ${level === "ok" && state.lastTickAt ? "ok" : level}`;
  }

  // ==================== UI ====================
  function renderTfs() {
    $("tfs").innerHTML = TFS.map((tf) => `<button data-tf="${tf}" class="${tf === cfg.tf ? "on" : ""}">${TF_LABEL[tf]}</button>`).join("");
  }

  let timeframeRevision = 0;
  function switchTf(tf) {
    if (!TFS.includes(tf) || tf === cfg.tf) return;
    cfg.tf = tf;
    timeframeRevision++;
    state.result = null;
    state.algoResult = null;
    $("mx-trace").replaceChildren();
    $("limits").replaceChildren();
    saveCfg();
    renderTfs();
    state.ltf = frames[tf]?.slice(-300) || [];
    state.aiLockUntil = 0;
    fc.reset();
    $("v-analysis").classList.add("syncing");
    $("sig-text").textContent = `Đang tải ${TF_LABEL[tf]}…`;
    if (Market.current(state.ltf, tf, Date.now())) analyze(true);
    else loadData();
    if ($("v-chart").classList.contains("on")) loadChart();
  }

  let chartTf = null;
  function loadChart() {
    if (chartTf === cfg.tf) return;
    chartTf = cfg.tf;
    const src =
      "https://s.tradingview.com/widgetembed/?symbol=OANDA%3AXAUUSD" +
      `&interval=${TV_RES[cfg.tf]}&theme=dark&style=1&locale=vi_VN&timezone=Asia%2FHo_Chi_Minh&hidesidetoolbar=1&saveimage=0&toolbarbg=0f1218`;
    $("chart-wrap").innerHTML = `<iframe src="${src}" title="Biểu đồ XAUUSD" allowfullscreen></iframe>`;
  }

  function showView(v) {
    for (const s of document.querySelectorAll(".view")) s.classList.toggle("on", s.id === `v-${v}`);
    for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.v === v);
    document.querySelector("main").scrollTop = 0;
    if (v === "chart") loadChart();
    if (v === "journal") renderJournal();
    if (v === "forecast") {
      fc.paint();
      fc.sync();
    }
  }

  // Read-only diagnostics (handy from chrome://inspect when testing the APK's background mode)
  window.__xauStatus = () => ({
    price: state.price,
    ticks: state.tickCount,
    feed: state.feed,
    offset: state.offset,
    offsetSource: state.offsetSource,
    raw: state.rawPrice,
    lastTickAt: state.lastTickAt,
    lastAnalyzedAt: state.lastAnalyzedAt,
    visibility: document.visibilityState,
    openTrades: state.journal.filter((t) => !Shared.isFinal(t)).length
  });

  // Android back button (APK): close the AI sheet, then return to the analysis tab; false = leave the app
  window.__xauBack = () => {
    if ($("ai-sheet").classList.contains("on")) {
      $("ai-sheet").classList.remove("on");
      return true;
    }
    if (!$("v-analysis").classList.contains("on")) {
      showView("analysis");
      return true;
    }
    return false;
  };

  function fillSettings() {
    $("cap").value = cfg.cap;
    $("risk").value = cfg.risk;
    $("td-key").value = cfg.tdKey;
    $("gm-key").value = cfg.gmKey;
    $("gm-model").value = cfg.gmModel;
    $("zl-token").value = cfg.zlToken;
    $("zl-chat").value = cfg.zlChat;
    $("o-zalo").checked = cfg.zlAuto;
    $("slm").value = String(cfg.slm);
    $("o-pa-smc").checked = !!cfg.paSmc;
    $("o-smc").checked = cfg.smc;
    $("o-one").checked = cfg.one;
    $("cost-usd").value = cfg.cost;
    $("maxloss").value = cfg.maxLoss;
    $("o-autolog").checked = cfg.autolog;
    $("o-sound").checked = cfg.sound;
    $("o-wake").checked = cfg.wake;
    $("o-bg").checked = cfg.bg;
    if (Native) {
      document.querySelectorAll(".native-only").forEach((el) => (el.hidden = false));
      document.querySelectorAll(".web-only").forEach((el) => (el.hidden = true));
    }
    updateNotifyBtn();
  }

  function updateNotifyBtn() {
    const b = $("b-notify");
    if (Native) {
      const bb = $("b-battery");
      const exempt = Native.isBatteryExempt();
      bb.textContent = exempt ? "Đã tắt" : "Mở cài đặt";
      bb.disabled = exempt;
      const st = Native.notifyPermission();
      b.textContent = st === "granted" ? "Đã bật" : st === "denied" ? "Bị chặn (mở Cài đặt)" : "Cho phép";
      b.disabled = st === "granted";
      return;
    }
    if (!("Notification" in window)) {
      b.textContent = "Không hỗ trợ";
      b.disabled = true;
    } else if (Notification.permission === "granted") {
      b.textContent = "Đã bật";
      b.disabled = true;
    } else if (Notification.permission === "denied") {
      b.textContent = "Bị chặn";
      b.disabled = true;
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  // Downscale a picked screenshot so the Gemini request stays small
  function readImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }

  async function runAi() {
    if (!cfg.gmKey) {
      $("ai-sheet").classList.remove("on");
      showView("settings");
      $("gm-key").focus();
      toast("Nhập Gemini API key trước");
      return;
    }
    const base = state.algoResult;
    const revision = timeframeRevision;
    if (!base) return toast("Chưa có dữ liệu để phân tích");
    const btn = $("ai-run");
    btn.disabled = true;
    btn.textContent = "AI đang đọc…";
    try {
      const ctx = { ...base.rawContextForAI, historyForecast: fc.context() };
      const { hasImage, body } = Gemini.buildRequestBody(ctx, state.aiImage);
      const out = await Gemini.generate({
        apiKey: cfg.gmKey,
        model: cfg.gmModel || Gemini.DEFAULT_MODEL,
        body,
        fetchImpl: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(90000) })
      });
      if (revision !== timeframeRevision || !synchronized() || base.frame.openTime !== state.algoResult?.frame.openTime)
        return toast("Dữ liệu đã thay đổi, bỏ qua kết quả AI cũ");
      if (out.busy) toast(`Model ${out.busy} đang quá tải: lần này dùng ${out.model}`);
      if (out.replaced) {
        cfg.gmModel = out.model;
        saveCfg();
        $("gm-model").value = out.model;
        toast(`Model cũ không còn dùng được, đã tự chuyển sang ${out.model}`);
      }
      const res = Gemini.mergeResult(base, out.data, { model: out.model, hasImage, useNewsFilter: false });
      state.aiLockUntil = Date.now() + 120000;
      render(res);
      $("ai-sheet").classList.remove("on");
      showView("analysis");
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Phân tích";
    }
  }

  function bindEvents() {
    document.addEventListener("pointerdown", unlockAudio, { once: true });
    $("tfs").addEventListener("click", (e) => {
      const tf = e.target.closest("button")?.dataset.tf;
      if (tf) switchTf(tf);
    });
    $("mx-board").addEventListener("click", (e) => switchTf(e.target.closest("[data-frame]")?.dataset.frame));
    $("fc-mini").addEventListener("click", () => showView("forecast"));
    $("b-fc").addEventListener("click", () => {
      fc.sync(true);
    });
    $("nav").addEventListener("click", (e) => {
      const v = e.target.closest("button")?.dataset.v;
      if (v) showView(v);
    });
    $("b-scan").addEventListener("click", () => {
      state.aiLockUntil = 0;
      loadData();
      toast("Đang quét lại…");
    });
    $("b-save").addEventListener("click", () => {
      if (state.result && synchronized()) toast(recordTrade(state.result, true) ? "Đã lưu kèo" : "Kèo đã có");
    });
    $("b-copy").addEventListener("click", async () => {
      if (state.result) toast((await copyText(signalText(state.result))) ? "Đã copy" : "Không copy được");
    });
    $("b-zalo").addEventListener("click", () => state.result && shareZalo(signalText(state.result)));
    $("b-zl-find").addEventListener("click", async () => {
      const st = $("zl-status");
      st.textContent = "Đang tìm tin nhắn gửi tới bot…";
      try {
        const chats = await Zalo.findChats({ token: $("zl-token").value.trim(), fetchImpl: zaloFetch });
        if (!chats.length) return (st.textContent = "Chưa thấy tin nào. Nhắn 1 tin cho bot (vd: hi) rồi bấm lại.");
        $("zl-chat").value = chats[0].id;
        st.textContent = `Đã lấy chat ID của ${chats[0].name || "bạn"}. Bấm "Gửi thử" rồi Lưu cấu hình.`;
      } catch (e) {
        st.textContent = e.message;
      }
    });
    $("b-zl-test").addEventListener("click", async () => {
      const st = $("zl-status");
      st.textContent = "Đang gửi…";
      try {
        await zaloSend("✅ XAU Pro đã kết nối Zalo. Kèo và cảnh báo sẽ được gửi vào đây.", $("zl-token").value.trim(), $("zl-chat").value.trim());
        st.textContent = "Đã gửi! Kiểm tra Zalo rồi bấm Lưu cấu hình.";
      } catch (e) {
        st.textContent = e.message;
      }
    });
    $("limits").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act]");
      const p = btn && state.result?.limitPlans?.[Number(btn.dataset.idx)];
      if (!p) return;
      if (Shared.watchOnly(p,cfg.tf) || Shared.costBlocked(p, cfg.cost) || p.tf !== cfg.tf || !synchronized() || !Market.usable(p, state.price)) {
        analyze(true);
        return toast("Lệnh đã chạm, hết hạn hoặc mất đồng bộ");
      }
      if (btn.dataset.act === "save") return toast(recordLimit(p) ? "Đã lưu lệnh chờ vào Thống kê" : "Lệnh chờ này đã có");
      if (btn.dataset.act === "zalo") return shareZalo(limitText(p));
      toast((await copyText(limitText(p))) ? "Đã copy lệnh chờ" : "Không copy được");
    });
    $("b-ai").addEventListener("click", () => $("ai-sheet").classList.add("on"));
    $("ai-cancel").addEventListener("click", () => $("ai-sheet").classList.remove("on"));
    $("ai-run").addEventListener("click", runAi);
    $("ai-file").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      state.aiImage = f ? await readImage(f).catch(() => null) : null;
      const p = $("ai-preview");
      p.style.display = state.aiImage ? "block" : "none";
      if (state.aiImage) p.src = state.aiImage;
    });
    for (const id of ["cap", "risk"]) {
      $(id).addEventListener("input", (e) => {
        cfg[id] = Math.max(0, parseFloat(e.target.value) || 0);
        saveCfg();
        updateLot();
        if (state.result) renderLimits(state.result);
      });
    }
    $("b-clear").addEventListener("click", () => {
      if (!$("b-clear").dataset.armed) {
        $("b-clear").dataset.armed = "1";
        $("b-clear").textContent = "Bấm lần nữa để xóa";
        setTimeout(() => {
          delete $("b-clear").dataset.armed;
          $("b-clear").textContent = "Xóa lịch sử";
        }, 3000);
        return;
      }
      state.journal = [];
      persistJournal();
      toast("Đã xóa lịch sử");
    });
    $("b-notify").addEventListener("click", async () => {
      try {
        if (Native) Native.requestNotifyPermission();
        else await Notification.requestPermission();
      } catch (_) {}
      updateNotifyBtn();
    });
    window.addEventListener("xau-native-perm", updateNotifyBtn);
    // Background mode: notification permission first, then the battery exemption (without it
    // Android cuts the network in Doze and alerts arrive late)
    let batteryAsked = false;
    window.addEventListener("xau-native-perm", () => {
      if (!Native || !cfg.bg || batteryAsked || Native.notifyPermission() !== "granted") return;
      if (!Native.isBatteryExempt()) {
        batteryAsked = true;
        Native.openBatterySettings();
      }
    });
    $("b-battery").addEventListener("click", () => {
      try {
        Native?.openBatterySettings();
      } catch (_) {}
    });
    $("b-savecfg").addEventListener("click", () => {
      const cost = $("cost-usd").valueAsNumber;
      if (!Number.isFinite(cost) || cost < 0) return toast("Kiểm tra chi phí khứ hồi");
      cfg.cost = cost;
      const tdChanged = cfg.tdKey !== $("td-key").value.trim();
      cfg.tdKey = $("td-key").value.trim();
      cfg.gmKey = $("gm-key").value.trim();
      cfg.gmModel = $("gm-model").value.trim();
      cfg.zlToken = $("zl-token").value.trim();
      cfg.zlChat = $("zl-chat").value.trim();
      cfg.zlAuto = $("o-zalo").checked;
      cfg.slm = parseFloat($("slm").value) || 1.5;
      cfg.paSmc = $("o-pa-smc").checked;
      cfg.smc = $("o-smc").checked;
      cfg.one = $("o-one").checked;
      cfg.maxLoss = Math.max(0, Math.min(10, Math.round(Number($("maxloss").value) || 0)));
      cfg.autolog = $("o-autolog").checked;
      cfg.sound = $("o-sound").checked;
      cfg.wake = $("o-wake").checked;
      cfg.bg = $("o-bg").checked;
      saveCfg();
      if (Native && cfg.bg) {
        if (Native.notifyPermission() !== "granted") Native.requestNotifyPermission();
        else window.dispatchEvent(new Event("xau-native-perm"));
      }
      applyWake();
      if (tdChanged) state.offsetAt = 0;
      refreshOffset(true).then(() => analyze(true));
      toast("Đã lưu cấu hình");
      showView("analysis");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        store.set("xau_m_checked", state.checkedAt);
        return;
      }
      applyWake();
      // Back from background: the stream may have been cut and candles are stale
      if (Date.now() - state.lastTickAt > 30000) {
        if (!state.ws || state.ws.readyState !== WebSocket.OPEN) connectWs();
        loadData();
      }
    });
  }

  // ==================== START ====================
  function start() {
    renderTfs();
    fillSettings();
    renderJournal();
    bindEvents();
    loadData();
    connectWs();
    applyWake();
    // In the APK's background mode the page keeps running hidden and must keep analysing
    // Re-analyse every second (signals still come from closed bars only)
    setInterval(() => (document.visibilityState === "visible" || (Native && cfg.bg)) && analyze(false), ANALYSIS_INTERVAL_MS);
    setInterval(() => {
      renderHealth();
      if (marketOpen() && !loading && Date.now() - lastLoad > 15000 &&
          TFS.some((tf) => !Market.current(frames[tf], tf, Date.now()))) loadData();
    }, 1000);
    // Watchdog: after a network drop (Doze, Wi-Fi switch) a WebSocket can die without onclose.
    // Reconnect and backfill missed candles when the feed has been silent too long.
    let lastRevive = Date.now();
    setInterval(() => {
      const silent = Date.now() - (state.lastWsAt || 0);
      if (!marketOpen() || silent < 60000 || Date.now() - lastRevive < 60000) return;
      if (document.visibilityState !== "visible" && !(Native && cfg.bg)) return;
      lastRevive = Date.now();
      connectWs();
      loadData();
    }, 15000);
    // A fresh set of candles also repairs gaps after a brief disconnect.
    setInterval(() => { if (marketOpen() && !loading) loadData(); }, 5 * 60000);
    setInterval(() => refreshOffset(), 1500);
    // Running on the PAXG fallback: go back to XAUUSDT as soon as it answers again
    setInterval(async () => {
      if (state.feed !== "PAXG" || (document.visibilityState !== "visible" && !(Native && cfg.bg))) return;
      if (await getJson(FEEDS.XAUUSDT.price, FEEDS.XAUUSDT.rest).catch(() => null)) loadData();
    }, 60000);
    // REST is a fallback only. A newer stream quote wins over any in-flight HTTP result.
    let polling = false;
    setInterval(async () => {
      if (polling || !marketOpen() || Date.now() - state.lastTickAt < 4000) return;
      if (document.visibilityState !== "visible" && !(Native && cfg.bg)) return;
      const feed = state.feed;
      const seq = state.tickCount;
      const started = Date.now();
      polling = true;
      try {
        const j = await getJson(FEEDS[feed].price, FEEDS[feed].rest);
        if (feed === state.feed && seq === state.tickCount && Date.now() - started < 5000 &&
            (!j.time || Math.abs(Date.now() - j.time) < 10000)) onTick(+j.price, true, "REST");
      } catch (_) {} finally { polling = false; }
    }, 1500);

    const secure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if (!Native && "serviceWorker" in navigator && secure) navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  start();
})();
