#!/usr/bin/env node
/*
 * Walk-forward backtest of the XAUUSD Pro Analyzer signals.
 *
 * Runs the SAME engine (engine.js) and the SAME trade lifecycle (shared.js) as the
 * extension: after every closed bar the engine sees only closed candles + the next
 * bar's open as live price, auto-logs a trade with the extension's journal rules,
 * then each following bar's high/low advances the trades (SL assumed first when a
 * bar touches both SL and TP).
 *
 * Usage (from the project folder):
 *   node tools/backtest.mjs                       # M15, 60 days, PAXG (Binance), no key needed
 *   node tools/backtest.mjs --tf 5m --days 365    # price action scalping on M5 (recommended TF)
 *   node tools/backtest.mjs --tf 1h --days 180
 *   TWELVEDATA_KEY=xxx node tools/backtest.mjs --source twelvedata
 *   node tools/backtest.mjs --source csv --csv m15.csv [--csv-h4 h4.csv]
 *
 * Options:
 *   --tf 1m|5m|15m|30m|1h|4h   execution timeframe (default 15m)
 *   --days N                   test period (default 60)
 *   --source paxg|xauusdt|twelvedata|csv   (xauusdt = the phone app's feed, from 12/2025)
 *   --source xau-csv --csv FILE  replay continuous XAUUSDT M5 candles with market hours and NY H4
 *   --from YYYY-MM-DD --until YYYY-MM-DD   CSV only, UTC, end exclusive; earlier bars warm up indicators
 *   --csv FILE / --csv-h4 FILE CSV columns: time,open,high,low,close (time = unix s/ms or ISO, UTC)
 *   --sl 1.0|1.5|2.0           ATR multiplier fallback for the SL (HUD "x ATR" select, default 1.5)
 *   --no-smc                   disable the SMC filter (like the settings checkbox)
 *   --pa-smc                   require a same-direction sweep or OB/FVG at the signal close
 *   --mt5-alerts               also apply the MT5 historical filter (55%, at least 30 trades)
 *   --min-conf N               auto-log threshold (extension default 66)
 *   --spread USD               round-trip cost per trade in USD (default 0.50)
 *   --realized-cost USD        also reprice the same fills at this total cost (USD/oz)
 *   --rules pa|v32|v31         signal rules: pa (default: price action scalping, stop entry, SL $5-10,
 *                              TP1 per timeframe, TP2 2R max $20) | v32 (SMC confluence of v3.2-3.3) | v31 (older)
 *   --limits                   test the BUY/SELL LIMIT plans at support/resistance instead of market
 *                              signals (one pending order per side at a time, like a trader would)
 *   --limit-entry edge|mid|deep  where in the zone the limit sits (default edge)
 *   --sl-buf ATR               stop distance beyond the zone's far edge (default 0.6)
 *   --one                      only one trade at a time (like the app's "Chỉ 1 kèo cùng lúc")
 *   --max-loss-day N           no new trade after N stop-losses in the trading day (app default 2)
 *   --h4-utc                   (xauusdt) H4 bars from 00:00 UTC instead of New York time
 *   --no-quality               price action without the v3.7 quality filter (H1 complete trend, signal bar
 *                              closed on the trend side of EMA20, no late-US session)
 *   --selective / --no-selective   M5 ATR filter (2 <= ATR < 5, on by default)
 *   --tp1 R                    TP1 distance in R (M5 1, otherwise 0.9; v3.8: --no-selective --tp1 0.6)
 *   --json FILE                also write every trade + summary as JSON
 *   --execution-m1 FILE        use verified M1 candles for fills and exits on xau-csv M5
 *   --source histdata --csv FILE   MetaTrader M1 bid quotes, fixed EST, M5 signals / M1 fills
 *   --winter-aim PCT           historical Winter simulation, 0.5 to 1 percent gross
 *                              at both planned targets (equal halves, fixed initial capital)
 *   --winter-size 50000|100000 initial simulated balance (default 50000)
 *
 * Not modelled: the USD red-news filter (no historical calendar), slippage, swaps.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Shared = require(path.join(ROOT, "shared.js"));
const PA = require(path.join(ROOT, "pa.js"));
const Engine = require(path.join(ROOT, "engine.js"));

// Sliding windows visit the same timestamps hundreds of times during a replay.
const dayStart = Shared.nyDayStartUtc;
const dayCache = new Map();
Shared.nyDayStartUtc = (ms) => {
  if (!dayCache.has(ms)) dayCache.set(ms, dayStart(ms));
  return dayCache.get(ms);
};

function utcDate(s) {
  const ms = Date.parse(s + "T00:00:00Z");
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== s) throw new Error("Ngày cần có dạng YYYY-MM-DD");
  return ms;
}

// ==================== CLI ====================
function parseArgs(argv) {
  const opts = {
    tf: "15m",
    days: 60,
    source: process.env.TWELVEDATA_KEY ? "twelvedata" : "paxg",
    csv: null,
    csvH4: null,
    sl: 1.5,
    smc: true,
    minConf: 66,
    spread: 0.5,
    rules: "pa",
    limits: false,
    limitEntry: "edge",
    slBuf: 0.6,
    one: false,
    maxLossDay: 0,
    quality: true,
    h4Utc: false,
    tp1: null,
    json: null,
    winterAim: null,
    winterSize: 50000
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--tf") opts.tf = next();
    else if (a === "--days") opts.days = Number(next());
    else if (a === "--source") opts.source = next();
    else if (a === "--csv") opts.csv = next();
    else if (a === "--execution-m1") opts.executionM1 = next();
    else if (a === "--from") opts.from = utcDate(next());
    else if (a === "--until") opts.until = utcDate(next());
    else if (a === "--csv-h4") opts.csvH4 = next();
    else if (a === "--sl") opts.sl = Number(next());
    else if (a === "--no-smc") opts.smc = false;
    else if (a === "--pa-smc") opts.requireSmc = true;
    else if (a === "--mt5-alerts") {opts.requireSmc=true;opts.mt5Alerts=true;}
    else if (a === "--min-conf") opts.minConf = Number(next());
    else if (a === "--spread") opts.spread = Number(next());
    else if (a === "--realized-cost") opts.realizedCost = Number(next());
    else if (a === "--json") opts.json = next();
    else if (a === "--rules") opts.rules = next();
    else if (a === "--limits") opts.limits = true;
    else if (a === "--limit-entry") opts.limitEntry = next();
    else if (a === "--sl-buf") opts.slBuf = Number(next());
    else if (a === "--one") opts.one = true;
    else if (a === "--max-loss-day") opts.maxLossDay = Number(next());
    else if (a === "--h4-utc") opts.h4Utc = true;
    else if (a === "--no-quality") opts.quality = false;
    else if (a === "--selective") opts.selective = true;
    else if (a === "--no-selective") opts.selective = false;
    else if (a === "--tp1") opts.tp1 = Number(next());
    else if (a === "--winter-aim") opts.winterAim = Number(next());
    else if (a === "--winter-size") opts.winterSize = Number(next());
    else if (a === "-h" || a === "--help") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]);
      process.exit(0);
    } else throw new Error(`Tham số không hợp lệ: ${a}`);
  }
  if (!TF_MIN[opts.tf]) throw new Error(`--tf phải là một trong: ${Object.keys(TF_MIN).join(", ")}`);
  if (!["csv", "xau-csv", "histdata", "xauusdt", "paxg", "twelvedata"].includes(opts.source)) throw new Error("Nguồn dữ liệu không hợp lệ");
  const fileSource = ["csv", "xau-csv", "histdata"].includes(opts.source);
  if (opts.source === "histdata" && (opts.tf !== "5m" || opts.csvH4 || opts.h4Utc)) throw new Error("HistData requires M5 and uses New York H4");
  if (opts.executionM1 && opts.source !== "xau-csv") throw new Error("--execution-m1 requires --source xau-csv");
  if (fileSource && !opts.csv) throw new Error("Cần --csv FILE");
  if (!fileSource && (opts.from != null || opts.until != null)) throw new Error("--from và --until chỉ dùng cho CSV");
  if (opts.until <= opts.from) throw new Error("--until phải sau --from");
  if (opts.source === "xau-csv" && (opts.tf !== "5m" || opts.csvH4 || opts.h4Utc)) throw new Error("xau-csv yêu cầu --tf 5m và tự gộp H4 New York");
  if (opts.tp1 !== null && !(opts.tp1 > 0 && opts.tp1 < 2)) throw new Error("--tp1 phải lớn hơn 0 và nhỏ hơn 2");
  if (opts.winterAim !== null && !(opts.winterAim >= 0.5 && opts.winterAim <= 1)) throw new Error("--winter-aim cần nằm trong 0.5 đến 1");
  if (![50000, 100000].includes(opts.winterSize)) throw new Error("--winter-size cần là 50000 hoặc 100000");
  if (!Number.isFinite(opts.spread) || opts.spread < 0) throw new Error("--spread cần là số không âm");
  if (opts.realizedCost !== undefined && !(Number.isFinite(opts.realizedCost) && opts.realizedCost >= 0)) throw new Error("--realized-cost cần là số không âm");
  return opts;
}

const TF_MIN = { "1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240 };
const WINDOW = 300; // bars the extension receives from TradingView
const WARMUP = 120; // first bars only feed indicators

// ==================== DATA ====================
async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).host}`);
  return res.json();
}

async function fetchPaxg(tf, startMs) {
  const out = [];
  let endTime = Date.now();
  while (true) {
    const url = `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${tf}&limit=1000&endTime=${endTime}`;
    const rows = await getJson(url);
    if (!rows.length) break;
    for (const k of rows) out.push({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
    if (rows[0][0] <= startMs) break;
    endTime = rows[0][0] - 1;
  }
  // Spot gold does not trade on weekends / daily break: drop those PAXG bars
  return dedupeSort(out).filter((c) => c.time >= startMs && Shared.isGoldMarketOpen(c.time));
}

// Binance gold perpetual (what the phone app reads since v3.7.1; listed 11/12/2025)
async function fetchXauusdt(tf, startMs) {
  const out = [];
  let since = startMs;
  while (since < Date.now()) {
    const rows = await getJson(`https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${tf}&limit=1500&startTime=${since}`);
    for (const k of rows) out.push({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
    if (rows.length < 1500) break;
    since = rows.at(-1)[0] + 1;
    await new Promise((r) => setTimeout(r, 250));
  }
  return dedupeSort(out).filter((c) => Shared.isGoldMarketOpen(c.time));
}

async function fetchTwelveData(tf, bars) {
  const key = process.env.TWELVEDATA_KEY;
  if (!key) throw new Error("Thiếu biến môi trường TWELVEDATA_KEY");
  const tdTf = { "1m": "1min", "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h" }[tf];
  const size = Math.min(5000, bars);
  const json = await getJson(
    `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${tdTf}&outputsize=${size}&timezone=UTC&apikey=${encodeURIComponent(key)}`
  );
  if (json.status === "error" || !Array.isArray(json.values)) throw new Error(json.message || "TwelveData lỗi");
  return dedupeSort(
    json.values.map((v) => ({
      time: Date.parse(v.datetime.replace(" ", "T") + (v.datetime.includes(" ") ? "Z" : "T00:00:00Z")),
      open: +v.open,
      high: +v.high,
      low: +v.low,
      close: +v.close,
      volume: +(v.volume || 0)
    }))
  );
}

function readCsv(file) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const header = lines[0].toLowerCase().split(/[,;\t]/).map((h) => h.trim());
  const hasHeader = header.some((h) => /time|date|open|close/.test(h));
  const idx = (name, fallback) => {
    const i = header.findIndex((h) => h.includes(name));
    return hasHeader && i >= 0 ? i : fallback;
  };
  const [it, io, ih, il, ic] = [idx("time", 0), idx("open", 1), idx("high", 2), idx("low", 3), idx("close", 4)];
  const iv = idx("volume", 5);
  const rows = [];
  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    const c = line.split(/[,;\t]/);
    const rawT = c[it].trim();
    let time = /^\d+(\.\d+)?$/.test(rawT) ? Number(rawT) : Date.parse(rawT.includes("T") || rawT.endsWith("Z") ? rawT : rawT + "Z");
    if (time < 1e11) time *= 1000; // unix seconds
    const bar = { time, open: +c[io], high: +c[ih], low: +c[il], close: +c[ic], volume: Number(c[iv]) };
    if (Number.isFinite(bar.time) && Number.isFinite(bar.close)) rows.push(bar);
  }
  return dedupeSort(rows);
}

// Build H4 bars from a lower timeframe (UTC-aligned 4h buckets)
function aggregate(candles, minutes) {
  const ms = minutes * 60000;
  const out = [];
  for (const c of candles) {
    const bucket = Math.floor(c.time / ms) * ms;
    const last = out.at(-1);
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
      last.volume += c.volume || 0;
    } else out.push({ time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 });
  }
  return out;
}

function dedupeSort(candles) {
  const map = new Map(candles.map((c) => [c.time, c]));
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

async function loadData(opts) {
  const tfMs = TF_MIN[opts.tf] * 60000;
  const testStart = Date.now() - opts.days * 86400000;
  const ltfStart = testStart - (WINDOW + 20) * tfMs * 1.6; // extra for weekends
  const h4Start = testStart - 90 * 86400000;

  if (opts.source === "histdata") {
    const quotes = [];
    let previous = 0;
    const recent = new Map();
    for (const line of fs.readFileSync(opts.csv, "utf8").trim().split(/\r?\n/)) {
      const [date, hhmm, ...fields] = line.split(",");
      const time = Date.parse(date.replaceAll(".", "-") + "T" + hhmm + ":00-05:00");
      const [open, high, low, close] = fields.map(Number);
      // Some MT files repeat an hour verbatim. Reject conflicting revisions.
      if (time <= previous && recent.get(time) === line) continue;
      if (!Number.isFinite(time) || time <= previous || !(low > 0 && low <= Math.min(open, close) &&
          high >= Math.max(open, close) && Number.isFinite(high))) throw new Error("Invalid HistData row: " + date + " " + hhmm);
      previous = time;
      recent.set(time, line);
      if (recent.size > 120) recent.delete(recent.keys().next().value);
      if (time + 60000 > (opts.until ?? Date.now())) break;
      if (Shared.isGoldMarketOpen(time)) quotes.push({ time, open, high, low, close });
    }
    const h1 = aggregate(quotes, 60);
    return { ltf: aggregate(quotes, 5), h4: Shared.aggregateH4Ny(h1), h1, quotes, label: "HistData XAUUSD bid, M5 / M1, H4 New York" };
  }
  if (opts.source === "csv" || opts.source === "xau-csv") {
    const raw = readCsv(opts.csv).filter((c) => c.time + tfMs <= (opts.until ?? Date.now()));
    const ny = opts.source === "xau-csv";
    if (ny && raw.some((c, i) => c.time % tfMs || (i && c.time - raw[i - 1].time !== tfMs) ||
      !(c.low > 0 && c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close) && Number.isFinite(c.high)))) {
      throw new Error("CSV XAUUSDT phải gồm nến M5 liên tục, OHLC hợp lệ, kể cả cuối tuần");
    }
    const ltf = ny ? raw.filter((c) => Shared.isGoldMarketOpen(c.time)) : raw;
    const h1 = TF_MIN[opts.tf] < 60 ? aggregate(ltf, 60) : null;
    if (ny) return { ltf, h4: Shared.aggregateH4Ny(h1), h1, label: `XAUUSDT M5 · ${path.basename(opts.csv)} · H4 New York` };
    const h4 = opts.csvH4 ? readCsv(opts.csvH4) : aggregate(ltf, 240);
    return { ltf, h4, h1, label: `CSV ${path.basename(opts.csv)}${opts.csvH4 ? "" : " (H4 gộp từ LTF)"}` };
  }
  if (opts.source === "twelvedata") {
    const ltfBars = Math.ceil((Date.now() - ltfStart) / tfMs);
    const ltf = await fetchTwelveData(opts.tf, ltfBars);
    const h4 = opts.tf === "4h" ? ltf : await fetchTwelveData("4h", 5000);
    const h1 = TF_MIN[opts.tf] < 60 ? await fetchTwelveData("1h", 5000) : null;
    const note = ltfBars > 5000 ? " (giới hạn 5000 nến)" : "";
    return { ltf, h4, h1, label: `TwelveData XAU/USD${note}` };
  }
  if (opts.source === "xauusdt") {
    const h1 = await fetchXauusdt("1h", h4Start);
    const h4 = opts.h4Utc ? aggregate(h1, 240) : Shared.aggregateH4Ny(h1);
    const ltf = opts.tf === "4h" ? h4 : opts.tf === "1h" ? h1 : await fetchXauusdt(opts.tf, ltfStart);
    return { ltf, h4, h1: TF_MIN[opts.tf] < 60 ? h1 : null, label: "Binance XAUUSDT (H4 theo giờ New York, như app)" };
  }
  const ltf = await fetchPaxg(opts.tf, ltfStart);
  const h4 = opts.tf === "4h" ? ltf : await fetchPaxg("4h", h4Start);
  const h1 = TF_MIN[opts.tf] < 60 ? await fetchPaxg("1h", h4Start) : null;
  return { ltf, h4, h1, label: "Binance PAXG/USDT (proxy vàng, đã lọc cuối tuần)" };
}

// ==================== SIMULATION ====================
// Same auto-log rules as content.js recordSignalToJournal()
const ACTIONABLE = ["BUY", "SELL", "BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP"];

function shouldLog(result, trades, minConf, now, tf) {
  if (!ACTIONABLE.includes(result.signal) || result.confidence < minConf) return false;
  if (result.setup.triggered || (result.setup.expiresAt && result.setup.expiresAt <= now)) return false;
  return !Shared.duplicateSignal(trades, tf, result.activeSide, result.setup.entry, now);
}

// The higher-TF bars known at `time`: closed bars + the bar in progress cut at `price`
// (its future high/low/close must not leak into the decision).
function htfWindow(bars, idx, price) {
  const w = bars.slice(Math.max(0, idx - WINDOW), idx).map((c) => ({ ...c }));
  if (w.length) {
    const cur = w.at(-1);
    Object.assign(cur, { high: Math.max(cur.open, price), low: Math.min(cur.open, price), close: price });
  }
  return w;
}

function runBacktest(ltf, h4, h1, opts, quotes) {
  const minutes = opts.executionM1 ? readCsv(opts.executionM1) : null;
  let minuteIndex = 0;
  const tfMs = TF_MIN[opts.tf] * 60000;
  const testStart = ["csv", "xau-csv", "histdata"].includes(opts.source) ? opts.from ?? ltf[WARMUP]?.time ?? 0 : Date.now() - opts.days * 86400000;
  if (testStart > ltf.at(-1).time) throw new Error("Không có nến trong khoảng đã chọn");
  const trades = [];
  const mt5=opts.mt5Alerts ? require(path.join(ROOT,"mt5","eligibility.cjs")) : null;
  let open = [];
  let h4Idx = 0;
  let h1Idx = 0;
  const lossesByDay = new Map(); // trading day → stop-losses (same rule as Shared.riskGate)
  let signalsSeen = 0;

  for (let i = WARMUP; i < ltf.length - 1; i++) {
    const next = ltf[i + 1];
    const decisionTime = next.time; // bar i closed; next bar just opened
    if (decisionTime < testStart) continue;

    // 1. Decide on the closed history (+ next open as live price), like the extension does
    const liveBar = { time: next.time, open: next.open, high: next.open, low: next.open, close: next.open, volume: 0 };
    const ltfWindow = ltf.slice(Math.max(0, i - WINDOW + 2), i + 1);
    ltfWindow.push(liveBar);

    while (h4Idx < h4.length && h4[h4Idx].time <= decisionTime) h4Idx++;
    const h4Window = htfWindow(h4, h4Idx, next.open);
    let h1Window = null;
    if (h1) {
      while (h1Idx < h1.length && h1[h1Idx].time <= decisionTime) h1Idx++;
      h1Window = htfWindow(h1, h1Idx, next.open);
    }

    const result = Engine.analyzeMarket({
      ltfCandles: ltfWindow,
      h4Candles: opts.tf === "4h" ? ltfWindow : h4Window,
      h1Candles: h1Window,
      livePrice: next.open,
      interval: opts.tf,
      slMultiplier: opts.sl,
      useSmcFilter: opts.smc,
      useNewsFilter: false,
      nowMs: decisionTime,
      rules: opts.rules,
      paOpts: { requireSmc: !!opts.requireSmc, quality: opts.quality, selective: !!opts.selective, ...(opts.tp1 ? { tp1R: opts.tp1 } : {}) },
      limitOpts: { entry: opts.limitEntry, slBuf: opts.slBuf }
    });
    if (ACTIONABLE.includes(result.signal)) signalsSeen++;

    if (quotes) {
      while (minuteIndex < quotes.length && quotes[minuteIndex].time < decisionTime) minuteIndex++;
    }
    const canEnter = () => (!quotes || quotes[minuteIndex]?.time === decisionTime) && !(opts.one && open.length) &&
      !(opts.maxLossDay > 0 && (lossesByDay.get(Shared.tradingDayKey(decisionTime)) || 0) >= opts.maxLossDay);
    if (opts.limits) {
      for (const p of result.limitPlans) {
        if (!canEnter()) break;
        if (open.some((t) => t.side === p.side)) continue; // one working order per side
        signalsSeen++;
        const t = {
          id: trades.length + 1,
          createdAt: decisionTime,
          createdPrice: next.open,
          expiresAt: p.expiresAt,
          tf: opts.tf,
          signal: p.signal,
          side: p.side,
          grade: p.grade,
          withH4: p.withTrend,
          stars: p.zone.stars,
          blocked: p.notes.some((n) => n.startsWith("TP1 vướng")),
          distAtr: p.zone.distAtr,
          touches: p.zone.touches,
          strength: p.zone.strength,
          hasH4: p.zone.labels.some((l) => l.includes("H4")),
          widthAtr: (p.zone.high - p.zone.low) / result.mtf.ltfAtr,
          ltfAligned: (p.side === "BUY") === (result.mtf.ltfBias === "BULLISH"),
          slAtr: p.slUsd / result.mtf.ltfAtr,
          killzone: result.killzone.code,
          confidence: result.confidence,
          entry: p.entry,
          sl: p.sl,
          tp1: p.tp1,
          tp2: p.tp2,
          slUsd: p.slUsd,
          status: "PENDING",
          approachedEntry: false,
          hitTp1: false,
          rMultiple: 0
        };
        trades.push(t);
        if (opts.winterAim !== null) t.plannedReward = (Math.abs(t.tp1 - t.entry) + Math.abs(t.tp2 - t.entry)) / 2;
        open.push(t);
      }
    } else if (
      shouldLog(result, trades, opts.minConf, decisionTime, opts.tf) &&
      (!mt5 || mt5.qualifies(mt5.reference(result.activeSide),55)) &&
      !Shared.costBlocked(result.setup, opts.spread) &&
      canEnter()
    ) {
      const s = result.setup;
      const t = {
        id: trades.length + 1,
        createdAt: decisionTime,
        createdPrice: next.open,
        tf: opts.tf,
        signal: result.signal,
        side: result.activeSide,
        confidence: result.confidence,
        killzone: result.killzone.code,
        // diagnostics: which scoring components were present when the trade was taken
        withH4: (result.activeSide === "BUY") === (result.mtf.h4Bias === "BULLISH"),
        withLtf: (result.activeSide === "BUY") === (result.mtf.ltfBias === "BULLISH"),
        ltfLabel: result.mtf.ltfLabel,
        rsi: Math.round(result.mtf.ltfRsi),
        sweep: result.sweep.scoreSide ? (result.sweep.scoreSide === result.activeSide ? "with" : "against") : result.sweep.type,
        touchingPOI: result.smc.isTouchingPOI,
        scoreGap: Math.abs(result.scores.bull - result.scores.bear),
        atr: result.mtf.ltfAtr,
        entry: +s.entry.toFixed(2),
        sl: +s.sl.toFixed(2),
        tp1: +s.tp1.toFixed(2),
        tp2: +s.tp2.toFixed(2),
        slUsd: Math.abs(+s.entry.toFixed(2) - +s.sl.toFixed(2)),
        status: result.signal.includes("LIMIT") || result.signal.includes("STOP") ? "PENDING" : "ACTIVE",
        entryType: result.setup.entryType === "STOP" ? "STOP" : undefined,
        expiresAt: result.setup.expiresAt || undefined,
        pattern: result.setup.pattern?.code || null,
        maxTp: opts.rules === "pa" ? 20 : undefined,
        approachedEntry: false,
        hitTp1: false,
        rMultiple: 0
      };
      trades.push(t);
      if (opts.winterAim !== null) t.plannedReward = (Math.abs(t.tp1 - t.entry) + Math.abs(t.tp2 - t.entry)) / 2;
      open.push(t);
    }

    // Each signal still uses the same closed M5 history. Only execution sees these bars.
    let execution = [next];
    if (quotes) {
      const start = minuteIndex;
      while (minuteIndex < quotes.length && quotes[minuteIndex].time < next.time + tfMs) minuteIndex++;
      execution = quotes.slice(start, minuteIndex);
    }
    if (minutes) {
      while (minuteIndex < minutes.length && minutes[minuteIndex].time < next.time) minuteIndex++;
      execution = minutes.slice(minuteIndex, minuteIndex + 5);
      if (execution.length !== 5 || execution.some((b, j) => b.time !== next.time + j * 60000 ||
          !Number.isFinite(b.volume) || b.volume < 0 ||
          !(b.low > 0 && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && Number.isFinite(b.high)))) {
        throw new Error("Invalid M1 candles at " + new Date(next.time).toISOString());
      }
      // An empty minute carries the previous price. It cannot fill an order.
      execution = execution.filter(b => b.volume > 0);
      if (!Number.isFinite(next.volume) || next.volume < 0 ||
          Math.abs(execution.reduce((sum, b) => sum + b.volume, 0) - next.volume) > 0.00001 ||
          (execution.length && (execution[0].open !== next.open || execution.at(-1).close !== next.close ||
          Math.max(...execution.map(b => b.high)) !== next.high || Math.min(...execution.map(b => b.low)) !== next.low))) {
        throw new Error("M1/M5 data mismatch at " + new Date(next.time).toISOString());
      }
      minuteIndex += 5;
    }
    for (const bar of execution) {
      const now = bar.time + (minutes || quotes ? 60000 : tfMs);
      for (const t of open) {
        const ev = Shared.stepTrade(t, { hi: bar.high, lo: bar.low, open: bar.open, close: bar.close, now });
        if (ev === "TP1") t.tp1At = now;
        if (ev === "FILL") t.filledAt = bar.time;
        if (ev === "SL") {
          const day = Shared.tradingDayKey(t.closedAt);
          lossesByDay.set(day, (lossesByDay.get(day) || 0) + 1);
        }
      }
    }
    open = open.filter((t) => !Shared.isFinal(t));
  }
  return { trades, signalsSeen, testStart };
}

// ==================== REPORT ====================
// Historical ledger. Net simultaneous exits together because OHLC has no tick ordering.
function winterReport(trades, { winterSize, winterAim, spread }) {
  const exits = new Map();
  for (const t of trades) {
    if (!t.hitTp1 && t.status !== "SL") continue;
    if (!(t.plannedReward > 0 && Number.isFinite(t.plannedReward))) throw new Error("Khoảng TP dự kiến không hợp lệ");
    const quantity = winterSize * winterAim / 100 / t.plannedReward;
    const book = (time, price, fraction) => {
      const move = (price - t.entry) * (t.side === "BUY" ? 1 : -1);
      const pnl = quantity * fraction * (move - spread);
      exits.set(time, (exits.get(time) || 0) + pnl);
    };
    if (t.status === "SL") book(t.closedAt, t.sl, 1);
    if (t.hitTp1) book(t.tp1At ?? t.closedAt, t.tp1, 0.5);
    if (t.status === "TP2") book(t.closedAt, t.tp2, 0.5);
    if (t.status === "TP1_BE") book(t.closedAt, t.entry, 0.5);
  }
  const days = new Map();
  let net = 0, peakProfit = 0, worstTotalLoss = 0, worstDayLoss = 0;
  for (const [time, pnl] of [...exits].sort(([a], [b]) => a - b)) {
    const day = Shared.tradingDayKey(time);
    const dayNet = (days.get(day) || 0) + pnl;
    days.set(day, dayNet);
    net += pnl;
    peakProfit = Math.max(peakProfit, net);
    worstTotalLoss = Math.max(worstTotalLoss, -net);
    worstDayLoss = Math.max(worstDayLoss, -dayNet);
  }
  const daily = [...days.values()];
  const bestDay = daily.reduce((best, pnl) => Math.max(best, pnl), 0);
  const cents = (usd) => Math.round(usd * 100) / 100;
  const profitableDays = daily.filter((pnl) => cents(pnl) >= winterSize * 0.002).length;
  const sharePct = profitableDays >= 13 ? 100 : profitableDays >= 8 ? 90 : 80;
  return {
    initialBalanceUsd: winterSize, grossAimPct: winterAim, realizedNetUsd: cents(net),
    phase1TargetUsd: winterSize * 0.10, phase2TargetUsd: winterSize * 0.05,
    highestRealizedProfitPct: 100 * peakProfit / winterSize,
    worstDailyRealizedLossUsd: cents(worstDayLoss), dailyLossLimitUsd: winterSize * 0.03,
    worstRealizedLossFromStartUsd: cents(worstTotalLoss), totalLossLimitUsd: winterSize * 0.10,
    profitableDays, bestDayUsd: cents(bestDay), bestDaySharePct: net > 0 ? 100 * bestDay / net : null,
    meetsConsistencyAtEnd: cents(net) > 0 && 2 * cents(bestDay) <= cents(net),
    fundedSharePct: sharePct, fundedMinimumWithdrawalUsd: winterSize * 0.005,
    fundedPayoutCapUsd: winterSize * (sharePct === 100 ? 0.03 : sharePct === 90 ? 0.02 : 0.01)
  };
}

function summarize(trades, spread) {
  const closed = trades.filter((t) => ["TP2", "TP1_BE", "SL"].includes(t.status));
  const costR = (t) => spread / Math.max(1, t.slUsd);
  const netR = (t) => t.rMultiple - costR(t);
  const st = Shared.journalStats(trades);
  const sumNet = closed.reduce((a, t) => a + netR(t), 0);
  const gains = closed.filter((t) => netR(t) > 0).reduce((a, t) => a + netR(t), 0);
  const losses = -closed.filter((t) => netR(t) < 0).reduce((a, t) => a + netR(t), 0);

  // Max drawdown on the equity curve in R, in closing order
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of [...closed].sort((a, b) => a.closedAt - b.closedAt)) {
    eq += netR(t);
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
  }
  // The setup is traded as 2 orders of half size each, same entry and SL:
  // The second leg moves its SL to entry once the first leg takes profit at TP1.
  // Each leg in R of its own risk (the average of both legs is rMultiple above).
  const k = (t, lvl, fb) => (t.entry !== t.sl && Number.isFinite(lvl) ? Math.abs(lvl - t.entry) / Math.abs(t.entry - t.sl) : fb);
  const leg1 = (t) => (t.status === "SL" ? -1 : k(t, t.tp1, 1)) - costR(t);
  const leg2 = (t) => (t.status === "SL" ? -1 : t.status === "TP2" ? k(t, t.tp2, 2) : 0) - costR(t);
  const avg = (f) => (closed.length ? closed.reduce((a, t) => a + f(t), 0) / closed.length : 0);
  return {
    leg1R: avg(leg1),
    leg2R: avg(leg2),
    trades: trades.length,
    closed: closed.length,
    open: st.open,
    cancelled: trades.filter((t) => t.status === "CANCELLED").length,
    netWins: closed.filter((t) => netR(t) > 0).length,
    winRate1: st.winRate1,
    winRate2: st.winRate2,
    grossR: st.netR,
    netR: sumNet,
    avgR: closed.length ? sumNet / closed.length : 0,
    profitFactor: losses > 0 ? gains / losses : gains > 0 ? Infinity : 0,
    maxDrawdownR: maxDd
  };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const r2 = (x) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}R` : "∞");

function printGroup(title, trades, keyFn, spread) {
  const groups = new Map();
  for (const t of trades) {
    const k = keyFn(t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const rows = Array.from(groups.entries())
    .map(([k, list]) => {
      const s = summarize(list, spread);
      return { [title]: k, "Kèo": s.trades, "Đã đóng": s.closed, "Win TP1": pct(s.winRate1), "Đạt 1:2": pct(s.winRate2), "Tổng R (net)": r2(s.netR), "R/kèo": r2(s.avgR), "Lệnh TP1": r2(s.leg1R), "Lệnh 1:2": r2(s.leg2R) };
    })
    .sort((a, b) => b["Kèo"] - a["Kèo"]);
  console.table(rows);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`\nĐang tải dữ liệu (${opts.source}, ${opts.tf})...`);
  if (opts.rules === "pa" && !opts.limits) opts.tp1 ??= PA.riskFor(opts.tf).tp1R;
  opts.selective = opts.tf === "5m" && opts.rules === "pa" && !opts.limits && opts.quality && (opts.selective ?? true);
  const { ltf, h4, h1, quotes, label } = await loadData(opts);
  if (ltf.length < WARMUP + 50) throw new Error(`Không đủ dữ liệu: ${ltf.length} nến`);

  const t0 = Date.now();
  const { trades, signalsSeen, testStart } = runBacktest(ltf, h4, h1, opts, quotes);
  const s = summarize(trades, opts.spread);
  const fixedFills = opts.realizedCost === undefined ? undefined : summarize(trades, opts.realizedCost);
  if (fixedFills) console.log(`Giữ nguyên ${fixedFills.closed} lệnh đóng, chi phí thực ${opts.realizedCost} USD/oz · ${r2(fixedFills.netR)} · sụt ${fixedFills.maxDrawdownR.toFixed(2)}R`);
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

  console.log(`\n================ BACKTEST XAUUSD PRO (${opts.tf.toUpperCase()}) ================`);
  console.log(`Dữ liệu      : ${label}`);
  console.log(`Giai đoạn    : ${fmt(Math.max(testStart, ltf[0].time))} → ${fmt(ltf.at(-1).time)} UTC (${ltf.length} nến, chạy ${Date.now() - t0} ms)`);
  console.log(`Kỷ luật      : ${opts.one ? "1 kèo một lúc" : "nhiều kèo cùng lúc"} | ${opts.maxLossDay > 0 ? `nghỉ sau ${opts.maxLossDay} lệnh thua/ngày` : "không giới hạn thua/ngày"}`);
  if (opts.rules === "pa" && !opts.limits) console.log(`Lọc chất lượng: ${opts.quality ? "BẬT" : "TẮT"} | TP1 ${opts.tp1}R`);
  console.log(`Cấu hình     : luật ${opts.rules} | SMC ${opts.smc ? "bật" : "tắt"} | SL ${opts.sl}x ATR | ngưỡng tự lưu ${opts.minConf}% | spread $${opts.spread} | lọc tin: KHÔNG mô phỏng`);
  console.log(`Tín hiệu     : ${signalsSeen} lần engine báo lệnh → ${s.trades} kèo được lưu (trùng/độ tin cậy thấp bị bỏ)`);
  console.log(`Kèo          : ${s.closed} đã đóng | ${s.open} còn mở | ${s.cancelled} lệnh chờ hủy/hết hạn`);
  console.log(`Win (TP1)    : ${pct(s.winRate1)}   |   Đạt TP2 (1:2): ${pct(s.winRate2)}`);
  console.log(`Thắng sau spread: ${s.closed ? pct(s.netWins / s.closed) : "chưa có mẫu"} (${s.netWins}/${s.closed} kèo đã đóng)`);
  if (opts.winterAim !== null) {
    s.winter = winterReport(trades, opts);
    console.log("Winter mô phỏng theo lãi/lỗ đã chốt (USD), ngày đổi lúc 17h New York:");
    console.table(s.winter);
    console.log("Chưa tính lỗ thả nổi, hoa hồng, swap hoặc điều kiện tin tức. Giờ reset và cơ sở tính lỗ ngày là giả định của mô phỏng.");
  }
  console.log(`Tổng R       : ${r2(s.grossR)} gộp  →  ${r2(s.netR)} sau spread   (${r2(s.avgR)} / kèo)`);
  console.log(`Profit factor: ${Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"}   |   Sụt giảm tối đa: -${s.maxDrawdownR.toFixed(2)}R`);
  console.log(`Theo từng lệnh: Lệnh 1 (TP1) ${r2(s.leg1R)}/lệnh  |  Lệnh 2 (TP 1:2, dời SL về entry khi lệnh 1 chốt) ${r2(s.leg2R)}/lệnh`);
  if (s.closed < 30) console.log(`\n⚠️  Chỉ ${s.closed} kèo đã đóng: quá ít để kết luận. Hãy tăng --days.`);
  if (opts.source === "paxg") console.log("ℹ️  PAXG là proxy: giá/cấu trúc gần nhưng không giống hệt OANDA XAUUSD. Dùng --source twelvedata hoặc --csv để sát thực tế hơn.");

  if (trades.length && opts.limits) {
    const filled = trades.filter((t) => t.filledAt || ["TP2", "TP1_BE", "SL", "RUN_TP2", "ACTIVE"].includes(t.status));
    console.log(`Khớp lệnh    : ${filled.length}/${trades.length} lệnh chờ được khớp`);
    console.log("\nTheo hạng gợi ý (A = thuận H4 + khung vào lệnh cùng chiều, B = chỉ thuận H4, C = ngược H4):");
    printGroup("Hạng", trades, (t) => t.grade, opts.spread);
    console.log("Theo chiều H4:");
    printGroup("So với H4", trades, (t) => (t.withH4 ? "Thuận H4" : "Ngược H4"), opts.spread);
    console.log("Theo độ mạnh vùng:");
    printGroup("Sao", trades, (t) => "★".repeat(t.stars), opts.spread);
    console.log("Theo lệnh:");
    printGroup("Lệnh", trades, (t) => `${t.signal}${t.withH4 ? " (thuận H4)" : " (ngược H4)"}`, opts.spread);
  } else if (trades.length) {
    if (opts.rules === "pa") {
      console.log("\nTheo mẫu nến Price Action:");
      printGroup("Mẫu nến", trades, (t) => t.pattern || "--", opts.spread);
    }
    console.log("\nTheo loại tín hiệu:");
    printGroup("Tín hiệu", trades, (t) => t.signal, opts.spread);
    console.log("Theo phiên:");
    printGroup("Phiên", trades, (t) => t.killzone, opts.spread);
    console.log("Theo độ tin cậy:");
    printGroup("Độ tin cậy", trades, (t) => (t.confidence >= 85 ? "85-95%" : t.confidence >= 75 ? "75-84%" : "66-74%"), opts.spread);
  }

  if (opts.json) {
    fs.writeFileSync(opts.json, JSON.stringify({ options: opts, dataSource: label, summary: s, fixedFills, trades }, null, 2));
    console.log(`Đã ghi chi tiết: ${opts.json}`);
  }
}

main().catch((err) => {
  console.error("Lỗi:", err.message);
  process.exit(1);
});
