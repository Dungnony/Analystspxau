/*
 * XAU Pro: forecast from history (analog / nearest-neighbour method).
 *
 * 1. Describe every closed bar of a long history with a few ATR-normalised features
 *    (recent momentum, distance to EMA20/50, place in the 50-bar range, volatility regime,
 *    last candle body, time of day).
 * 2. Find the K past bars that look most like the last closed bar (only bars whose future
 *    is already known, never overlapping each other).
 * 3. What price did after those K moments = the forecast: chance of going up, median move,
 *    80% / 50% price bands per horizon, and the race "+TP before -SL" for a BUY and a SELL.
 * 4. Walk-forward check: replay the method on the last part of the history using only data
 *    before each test point, so the app can show how often it was actually right.
 *
 * Moves of each analog are rescaled by ATR(now) / ATR(then) so quiet and wild periods compare.
 * Shared by the extension (background.js), the phone app and tools/forecast-eval.mjs.
 */
(function (root) {
  "use strict";

  const TF_MS = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "4h": 14400e3 };
  // History to read per timeframe (Binance: 1000 bars per request)
  const HISTORY_BARS = { "1m": 10080, "5m": 17280, "15m": 17280, "30m": 17520, "1h": 17520, "4h": 6570 };
  // Horizons in bars per timeframe, chosen to read as round durations
  const HORIZONS = {
    "1m": [15, 30, 60, 120],
    "5m": [3, 6, 12, 24],
    "15m": [2, 4, 8, 16],
    "30m": [2, 4, 8, 16],
    "1h": [1, 4, 8, 24],
    "4h": [1, 3, 6, 12]
  };
  const DEFAULTS = {
    k: 60, // analogs per forecast
    sl: 10, // $ stop for the BUY/SELL race (user's scalping max)
    tps: [10, 20], // $ targets: 1:1 and 1:2
    spread: 0.3,
    mainIdx: 2, // horizon used for the headline + walk-forward check
    evalPoints: 300,
    evalFrac: 0.3, // test points come from the last 30% of the history
    minHistory: 800
  };
  const WARMUP = 100;
  const D = 10;
  const WEIGHTS = [1, 1, 0.8, 1, 0.9, 0.9, 0.7, 0.6, 0.6, 0.6];

  const fmtDur = (ms) => {
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m} phút`;
    const h = m / 60;
    if (h < 24) return `${Number.isInteger(h) ? h : h.toFixed(1)} giờ`;
    const d = h / 24;
    return `${Number.isInteger(d) ? d : d.toFixed(1)} ngày`;
  };

  function emaArr(v, p) {
    const out = new Float64Array(v.length);
    const k = 2 / (p + 1);
    out[0] = v[0];
    for (let i = 1; i < v.length; i++) out[i] = v[i] * k + out[i - 1] * (1 - k);
    return out;
  }

  // Columns + features for every bar. Bars before WARMUP get NaN features.
  function prepare(candles) {
    const n = candles.length;
    const O = new Float64Array(n), H = new Float64Array(n), L = new Float64Array(n), C = new Float64Array(n), T = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      O[i] = c.open; H[i] = c.high; L[i] = c.low; C[i] = c.close; T[i] = c.time;
    }
    const TR = new Float64Array(n);
    for (let i = 0; i < n; i++) TR[i] = i ? Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])) : H[i] - L[i];
    const ATR = new Float64Array(n); // Wilder 14
    let a = 0;
    for (let i = 0; i < n; i++) {
      a = i < 14 ? (a * i + TR[i]) / (i + 1) : (a * 13 + TR[i]) / 14;
      ATR[i] = Math.max(a, 1e-6);
    }
    const TR100 = new Float64Array(n); // mean true range over 100 bars
    let s = 0;
    for (let i = 0; i < n; i++) {
      s += TR[i];
      if (i >= 100) s -= TR[i - 100];
      TR100[i] = s / Math.min(i + 1, 100);
    }
    const E20 = emaArr(C, 20), E50 = emaArr(C, 50);
    const X = new Float64Array(n * D).fill(NaN);
    for (let i = WARMUP; i < n; i++) {
      const at = ATR[i];
      let hh = -Infinity, ll = Infinity;
      for (let j = i - 49; j <= i; j++) {
        if (H[j] > hh) hh = H[j];
        if (L[j] < ll) ll = L[j];
      }
      const d = new Date(T[i]);
      const hr = ((d.getUTCHours() + d.getUTCMinutes() / 60) / 24) * 2 * Math.PI;
      const row = i * D;
      X[row] = (C[i] - C[i - 3]) / at;
      X[row + 1] = (C[i] - C[i - 12]) / at;
      X[row + 2] = (C[i] - C[i - 48]) / at;
      X[row + 3] = (C[i] - E20[i]) / at;
      X[row + 4] = (E20[i] - E50[i]) / at;
      X[row + 5] = hh > ll ? (C[i] - ll) / (hh - ll) : 0.5;
      X[row + 6] = at / Math.max(TR100[i], 1e-6);
      X[row + 7] = (C[i] - O[i]) / at;
      X[row + 8] = Math.sin(hr);
      X[row + 9] = Math.cos(hr);
    }
    // z-score each feature, then fold the weight in so distance is a plain sum of squares
    for (let f = 0; f < D; f++) {
      let m = 0, q = 0, cnt = 0;
      for (let i = WARMUP; i < n; i++) {
        const v = X[i * D + f];
        m += v; q += v * v; cnt++;
      }
      m /= cnt || 1;
      const sd = Math.sqrt(Math.max(q / (cnt || 1) - m * m, 1e-9));
      for (let i = WARMUP; i < n; i++) X[i * D + f] = ((X[i * D + f] - m) / sd) * WEIGHTS[f];
    }
    return { n, O, H, L, C, T, ATR, X };
  }

  // K nearest past bars to bar q among [WARMUP, maxIdx], at least `gap` bars apart
  function neighbours(P, q, maxIdx, k, gap) {
    const { X } = P;
    const m = Math.min(k * 8, maxIdx - WARMUP + 1);
    if (m < k) return [];
    // bounded max-heap of the m smallest distances
    const hd = new Float64Array(m), hi = new Int32Array(m);
    let size = 0;
    const qr = q * D;
    for (let i = WARMUP; i <= maxIdx; i++) {
      const r = i * D;
      let d = 0;
      for (let f = 0; f < D; f++) {
        const t = X[r + f] - X[qr + f];
        d += t * t;
      }
      if (size < m) {
        let c = size++;
        hd[c] = d; hi[c] = i;
        while (c > 0) {
          const p = (c - 1) >> 1;
          if (hd[p] >= hd[c]) break;
          [hd[p], hd[c]] = [hd[c], hd[p]];
          [hi[p], hi[c]] = [hi[c], hi[p]];
          c = p;
        }
      } else if (d < hd[0]) {
        hd[0] = d; hi[0] = i;
        let c = 0;
        for (;;) {
          const l = 2 * c + 1, rr = l + 1;
          let big = c;
          if (l < m && hd[l] > hd[big]) big = l;
          if (rr < m && hd[rr] > hd[big]) big = rr;
          if (big === c) break;
          [hd[big], hd[c]] = [hd[c], hd[big]];
          [hi[big], hi[c]] = [hi[c], hi[big]];
          c = big;
        }
      }
    }
    const order = Array.from({ length: size }, (_, j) => j).sort((x, y) => hd[x] - hd[y]);
    const picked = [];
    for (const j of order) {
      const idx = hi[j];
      if (picked.some((p) => Math.abs(p.i - idx) < gap)) continue;
      picked.push({ i: idx, d: hd[j] });
      if (picked.length >= k) break;
    }
    return picked;
  }

  const quant = (sorted, p) => {
    if (!sorted.length) return NaN;
    const x = (sorted.length - 1) * p;
    const lo = Math.floor(x), hi = Math.ceil(x);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (x - lo);
  };

  // First touch of +tp / -sl (in $, from the analog's close, rescaled) within `bars`.
  // BUY fills at the ask (close + spread), SELL at the bid; both stop/target on the same bar = loss.
  function race(P, i, scale, bars, side, tp, sl, spread) {
    const { H, L, C, n } = P;
    const c0 = C[i];
    const end = Math.min(n - 1, i + bars);
    for (let t = i + 1; t <= end; t++) {
      const hi = (H[t] - c0) * scale, lo = (L[t] - c0) * scale;
      let hitTp, hitSl;
      if (side === "BUY") {
        hitTp = hi >= tp + spread;
        hitSl = lo <= -sl + spread;
      } else {
        hitTp = lo <= -tp - spread;
        hitSl = hi >= sl - spread;
      }
      if (hitSl) return -1;
      if (hitTp) return 1;
    }
    return 0;
  }

  function summarise(P, q, nb, horizons, o) {
    const { C, ATR, T } = P;
    const atrNow = ATR[q];
    const out = horizons.map((h) => {
      const moves = nb.map((x) => (C[x.i + h] - C[x.i]) * (atrNow / ATR[x.i])).sort((a, b) => a - b);
      const ups = moves.filter((v) => v > 0).length;
      return {
        bars: h,
        pUp: (ups + 1) / (moves.length + 2),
        median: quant(moves, 0.5),
        mean: moves.reduce((s, v) => s + v, 0) / (moves.length || 1),
        q10: quant(moves, 0.1),
        q25: quant(moves, 0.25),
        q75: quant(moves, 0.75),
        q90: quant(moves, 0.9)
      };
    });
    const raceBars = horizons.at(-1);
    const sides = {};
    for (const side of ["BUY", "SELL"]) {
      sides[side] = o.tps.map((tp) => {
        let w = 0, l = 0, open = 0;
        for (const x of nb) {
          const r = race(P, x.i, atrNow / ATR[x.i], raceBars, side, tp, o.sl, o.spread);
          if (r > 0) w++;
          else if (r < 0) l++;
          else open++;
        }
        const k = nb.length || 1;
        return { tp, sl: o.sl, win: w / k, loss: l / k, open: open / k };
      });
    }
    return { horizons: out, race: sides, raceBars, atr: atrNow, analogs: nb, at: T[q] };
  }

  // Walk-forward replay: only bars before each test point are searchable.
  async function evaluate(P, o, horizons, onProgress) {
    const maxH = horizons.at(-1);
    const hm = horizons[o.mainIdx];
    const gap = Math.max(3, Math.round(maxH / 2));
    const from = Math.max(WARMUP + o.minHistory, Math.floor(P.n * (1 - o.evalFrac)));
    const to = P.n - 1 - maxH;
    if (to - from < 50) return null;
    const step = Math.max(1, Math.floor((to - from) / o.evalPoints));
    let tests = 0, dirN = 0, dirOk = 0, confN = 0, confOk = 0, brier = 0, brierBase = 0, inBand = 0, upBase = 0;
    let tradeN = 0, tradeWin = 0, tradeR = 0;
    let lastYield = Date.now();
    for (let q = from; q <= to; q += step) {
      const nb = neighbours(P, q, q - maxH, o.k, gap);
      if (nb.length < o.k / 2) continue;
      const s = summarise(P, q, nb, horizons, { ...o, tps: [o.tps[0]] });
      const f = s.horizons[o.mainIdx];
      const move = P.C[q + hm] - P.C[q];
      const y = move > 0 ? 1 : 0;
      tests++;
      upBase += y;
      brier += (f.pUp - y) ** 2;
      brierBase += (0.5 - y) ** 2;
      if (move >= f.q10 && move <= f.q90) inBand++;
      if (Math.abs(f.pUp - 0.5) > 1e-9) {
        dirN++;
        if ((f.pUp > 0.5) === (y === 1)) dirOk++;
      }
      if (Math.abs(f.pUp - 0.5) >= 0.1) {
        confN++;
        if ((f.pUp > 0.5) === (y === 1)) confOk++;
      }
      // "Trade only when the app says >= 55%": what really happened on that side (1:1, SL $sl)
      const b = s.race.BUY[0], se = s.race.SELL[0];
      const best = b.win >= se.win ? ["BUY", b] : ["SELL", se];
      if (best[1].win >= 0.55 && best[1].win > best[1].loss) {
        const r = race(P, q, 1, maxH, best[0], o.tps[0], o.sl, o.spread);
        if (r !== 0) {
          tradeN++;
          if (r > 0) tradeWin++;
          tradeR += r > 0 ? o.tps[0] / o.sl : -1;
        }
      }
      if (onProgress && Date.now() - lastYield > 40) {
        onProgress((q - from) / (to - from));
        await new Promise((r) => setTimeout(r, 0));
        lastYield = Date.now();
      }
    }
    if (!tests) return null;
    return {
      tests,
      horizonBars: hm,
      from: P.T[from],
      to: P.T[to],
      dirAcc: dirN ? dirOk / dirN : NaN,
      confAcc: confN ? confOk / confN : NaN,
      confN,
      brierSkill: brierBase ? 1 - brier / brierBase : 0,
      bandCover: inBand / tests,
      baseUp: upBase / tests,
      trades: tradeN,
      tradeWin: tradeN ? tradeWin / tradeN : NaN,
      tradeR: tradeN ? tradeR / tradeN : NaN
    };
  }

  // Average range and up-share per hour of the day (Vietnam time, UTC+7)
  function hourStats(P) {
    const rng = new Float64Array(24), up = new Float64Array(24), cnt = new Float64Array(24);
    for (let i = 1; i < P.n; i++) {
      const h = (new Date(P.T[i]).getUTCHours() + 7) % 24;
      rng[h] += P.H[i] - P.L[i];
      up[h] += P.C[i] > P.O[i] ? 1 : 0;
      cnt[h]++;
    }
    let all = 0, allN = 0;
    for (let h = 0; h < 24; h++) {
      all += rng[h];
      allN += cnt[h];
    }
    const avg = all / (allN || 1);
    return {
      avgRange: avg,
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, range: cnt[h] ? rng[h] / cnt[h] : NaN, up: cnt[h] ? up[h] / cnt[h] : NaN, n: cnt[h] }))
    };
  }

  function verdictOf(main, ev) {
    const p = main.pUp;
    const lean = p >= 0.6 ? "TĂNG" : p <= 0.4 ? "GIẢM" : null;
    const ok = ev && ev.tests >= 100;
    const trust = ok && ev.dirAcc >= 0.54 && ev.brierSkill > 0 ? "khá" : ok && ev.dirAcc >= 0.52 && ev.brierSkill > -0.01 ? "trung bình" : "thấp";
    const pct = Math.round(p * 100);
    let text;
    if (trust === "thấp")
      text = `Hướng: không đoán được. Các lần giống hiện tại ${pct}% đi lên, nhưng thử lại trên quá khứ chỉ đúng ${ev ? (ev.dirAcc * 100).toFixed(0) : "--"}% (≈ tung đồng xu)`;
    else if (!lean) text = `Không rõ hướng (${pct}% tăng): các lần giống hiện tại chia đều hai phía`;
    else text = `Nghiêng ${lean} (${Math.round((lean === "TĂNG" ? p : 1 - p) * 100)}% các lần giống hiện tại đi ${lean.toLowerCase()})`;
    return { lean: trust === "thấp" ? "NONE" : lean || "NONE", trust, text };
  }

  /**
   * candles: closed bars, oldest first (the live bar must already be removed).
   * Returns null when the history is too short.
   */
  async function run(candles, tf, opts = {}, onProgress) {
    const o = { ...DEFAULTS, ...opts };
    const horizons = o.horizons || HORIZONS[tf] || HORIZONS["5m"];
    if (!candles || candles.length < WARMUP + o.minHistory) return null;
    const t0 = Date.now();
    const P = prepare(candles);
    const maxH = horizons.at(-1);
    const gap = Math.max(3, Math.round(maxH / 2));
    const q = P.n - 1;
    const nb = neighbours(P, q, q - maxH, o.k, gap);
    if (nb.length < 10) return null;
    const now = summarise(P, q, nb, horizons, o);
    // evalResult: reuse an earlier walk-forward check (it changes slowly, the live forecast does not)
    const ev = o.evalResult !== undefined ? o.evalResult : o.evalPoints > 0 ? await evaluate(P, o, horizons, onProgress) : null;
    const tfMs = TF_MS[tf] || 300e3;
    const hs = hourStats(P);
    const nowHour = (new Date(P.T[q] + tfMs).getUTCHours() + 7) % 24;
    const next = [0, 1, 2].map((k) => hs.hours[(nowHour + k) % 24]);
    const main = now.horizons[o.mainIdx];
    return {
      tf,
      bars: P.n,
      from: P.T[0],
      to: P.T[q],
      lastClose: P.C[q],
      atr: now.atr,
      k: nb.length,
      horizons: now.horizons.map((h) => ({ ...h, label: fmtDur(h.bars * tfMs) })),
      mainIdx: o.mainIdx,
      race: now.race,
      raceLabel: fmtDur(now.raceBars * tfMs),
      // the 5 closest past moments and what followed (main horizon)
      analogs: nb.slice(0, 5).map((x) => ({
        time: P.T[x.i],
        close: P.C[x.i],
        move: P.C[x.i + horizons[o.mainIdx]] - P.C[x.i],
        scaled: (P.C[x.i + horizons[o.mainIdx]] - P.C[x.i]) * (now.atr / P.ATR[x.i])
      })),
      // recent closes for the fan chart
      recent: Array.from(P.C.slice(Math.max(0, P.n - 60))),
      eval: ev,
      evalLabel: ev ? fmtDur(ev.horizonBars * tfMs) : null,
      hours: { avgRange: hs.avgRange, nowHour, next },
      verdict: verdictOf(main, ev),
      ms: Date.now() - t0
    };
  }

  // Short text block for Gemini / Zalo
  function toText(f, price) {
    if (!f) return "";
    const base = Number.isFinite(price) ? price : f.lastClose;
    const lines = [`Dự báo từ ${f.bars} nến quá khứ (${f.k} lần giống nhất): ${f.verdict.text}. Độ tin cậy hướng: ${f.verdict.trust}. Vùng 80% là khoảng phân vị 10–90 của mẫu lịch sử.`];
    for (const h of f.horizons) {
      lines.push(`- ${h.label}: ${Math.round(h.pUp * 100)}% tăng, trung vị ${h.median >= 0 ? "+" : ""}${h.median.toFixed(1)}$, vùng 80% ${(base + h.q10).toFixed(1)}-${(base + h.q90).toFixed(1)}`);
    }
    if (f.eval) lines.push(`Thử lại trên quá khứ (${f.eval.tests} lần): đúng hướng ${(f.eval.dirAcc * 100).toFixed(1)}%, giá nằm trong vùng 80%: ${(f.eval.bandCover * 100).toFixed(0)}%.`);
    return lines.join("\n");
  }

  // Request closed bars only. The feed, interval and NY boundaries match the quote app.
  async function loadHistory(tf, prev, getJson, isOpen, onProgress, feed = "XAUUSDT") {
    if (!Object.hasOwn(TF_MS, tf)) throw new Error("Khung không hợp lệ");
    const interval = tf === "4h" ? "1h" : tf;
    const ms = TF_MS[interval], count = HISTORY_BARS[interval], now = Date.now();
    const url = feed === "XAUUSDT" ? "/fapi/v1/klines?symbol=XAUUSDT" : "/api/v3/klines?symbol=PAXGUSDT";
    const cached = prev?.feed === feed && prev.interval === interval && now - prev.fullAt < 43200000 ? prev.raw : null;
    const bars = new Map((cached || []).map((c) => [c.time, c]));
    const end = Math.floor(now / ms) * ms;
    const starts = [];
    for (let s = Math.max(end - count * ms, cached?.at(-1)?.time ?? 0); s < end; s += ms * 1000) starts.push(s);
    for (let i = 0; i < starts.length; i += 3) {
      const batches = await Promise.all(starts.slice(i, i + 3).map((s) =>
        getJson(`${url}&interval=${interval}&limit=1000&startTime=${s}&endTime=${Math.min(end, s + 1000 * ms) - 1}`)));
      for (const rows of batches) {
        for (const k of rows) {
          const c = { time: +k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4] };
          if (c.time >= end || c.time % ms !== 0 || !(c.low > 0 && c.high >= Math.max(c.open, c.close) &&
              c.low <= Math.min(c.open, c.close) && Number.isFinite(c.high)) || (isOpen && !isOpen(c.time))) continue;
          bars.set(c.time, c);
        }
      }
      onProgress?.(Math.min(1, (i + 3) / starts.length));
    }
    const raw = [...bars.values()].sort((a, b) => a.time - b.time).slice(-count);
    const candles = tf === "4h" ? root.XauShared.aggregateH4Ny(raw).filter((c) => c.time + TF_MS[tf] <= now) : raw;
    return { candles, raw, interval, feed, fullAt: cached ? prev.fullAt : now };
  }

  function createService(getJson) {
    const tasks = new Map(), cache = new Map();
    return function request(tf, feed = "XAUUSDT", full = false) {
      const key = feed + "/" + tf;
      if (tasks.has(key)) return tasks.get(key);
      const task = (async () => {
        const prev = !full && cache.get(key);
        const hist = await loadHistory(tf, prev?.hist, getJson, root.XauShared.isGoldMarketOpen, null, feed);
        const reuse = prev && Date.now() - prev.evaluatedAt < 1800000;
        if (reuse && prev.data.to === hist.candles.at(-1)?.time) return prev.data;
        const data = await run(hist.candles, tf, reuse ? { evalResult: prev.data.eval } : {});
        if (!data) throw new Error("Chưa đủ lịch sử " + feed);
        data.feed = feed;
        cache.set(key, { hist, data, evaluatedAt: reuse ? prev.evaluatedAt : Date.now() });
        return data;
      })().finally(() => tasks.delete(key));
      tasks.set(key, task);
      return task;
    };
  }

  // Anchor one forecast to one closed bar on the selected chart. Never move the band with ticks.
  function createView({ active, request, mini, text, panel, visible, label }) {
    let version = 0, key = "", result = null, base = null, retryAt = 0, busy = false;
    const cache = new Map();
    const id = (a) => a && Number.isFinite(a.close) ? [a.tf, a.feed, a.closedTime].join("/") : "";
    const ready = () => result && key === id(active());
    function paint() {
      mini.hidden = !ready();
      if (!ready()) return;
      text.textContent = miniText(result, base);
      if (visible()) panel.innerHTML = html(result, { base, shift: base - result.lastClose, tfLabel: label(result.tf) });
    }
    function reset() {
      version++;
      key = "";
      result = null;
      busy = false;
      retryAt = 0;
      mini.hidden = true;
      panel.textContent = "Đang đồng bộ nến…";
    }
    async function sync(full = false) {
      const a = active();
      const next = id(a);
      if (key !== next || full) reset();
      if (!next || busy || (!full && Date.now() < retryAt) || ready()) return;
      key = next;
      const token = ++version;
      const slot = a.feed + "/" + a.tf;
      const saved = cache.get(slot);
      busy = true;
      panel.textContent = "Đang tính dự báo " + label(a.tf) + "…";
      try {
        const data = !full && saved?.key === next ? saved.data : await request(a.tf, a.feed, full);
        if (version !== token || id(active()) !== next) return;
        if (data?.tf !== a.tf || data.feed !== a.feed || data.to !== a.closedTime) throw new Error("Đang chờ đồng bộ nến đóng");
        base = saved?.key === next ? saved.base : a.close;
        result = data;
        cache.set(slot, { key: next, data, base });
        paint();
      } catch (err) {
        if (token !== version) return;
        panel.textContent = err.message + ". Sẽ tự thử lại.";
        retryAt = Date.now() + 15000;
      } finally {
        if (token === version) busy = false;
      }
    }
    return { reset, sync, paint, context: () => ready() ? toText(result, base) : null };
  }

  // ==================== SHARED VIEW (extension HUD + phone app) ====================
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const p0 = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "--");
  const p1 = (v) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : "--");
  const sgn = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}` : "--");
  const vn = (ms, withTime = true) => {
    const d = new Date(ms + 7 * 3600e3);
    const dd = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    return withTime ? `${dd} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` : dd;
  };

  // Fan chart: last closes, then 50% / 80% bands and the median path
  function fanSvg(f, base, shift) {
    const W = 340, H = 170, L = 4, R = 52, T = 10, B = 18;
    const recent = f.recent.map((c) => c + shift);
    const nR = recent.length;
    const pts = f.horizons.map((h) => ({ x: nR - 1 + h.bars, lo80: base + h.q10, hi80: base + h.q90, lo50: base + h.q25, hi50: base + h.q75, mid: base + h.median, label: h.label }));
    const xMax = pts.at(-1).x;
    const ys = [...recent, base, ...pts.flatMap((p) => [p.lo80, p.hi80])];
    let lo = Math.min(...ys), hi = Math.max(...ys);
    const pad = (hi - lo) * 0.06 || 1;
    lo -= pad;
    hi += pad;
    const ax = nR - 1;
    // history takes the left 55%, the forecast the right 45% (else 24 future bars look tiny)
    const split = L + 0.55 * (W - L - R);
    const sx = (x) => (x <= ax ? L + (x / Math.max(ax, 1)) * (split - L) : split + ((x - ax) / (xMax - ax)) * (W - R - split)).toFixed(1);
    const sy = (y) => (T + ((hi - y) / (hi - lo)) * (H - T - B)).toFixed(1);
    const band = (a, b) => `${sx(ax)},${sy(base)} ` + pts.map((p) => `${sx(p.x)},${sy(p[a])}`).join(" ") + " " + pts.slice().reverse().map((p) => `${sx(p.x)},${sy(p[b])}`).join(" ");
    const line = recent.map((c, i) => `${sx(i)},${sy(c)}`).join(" ") + ` ${sx(ax)},${sy(base)}`;
    const mid = `${sx(ax)},${sy(base)} ` + pts.map((p) => `${sx(p.x)},${sy(p.mid)}`).join(" ");
    const last = pts.at(-1);
    // right-edge price tags, pushed apart so they never overlap
    const tys = [+sy(last.hi80), +sy(last.mid), +sy(last.lo80)];
    if (tys[1] - tys[0] < 11) tys[1] = tys[0] + 11;
    if (tys[2] - tys[1] < 11) tys[2] = tys[1] + 11;
    let ti = 0;
    const tag = (y, txt, col) => `<text x="${W - R + 4}" y="${(tys[ti++] + 3.5).toFixed(1)}" fill="${col}" font-size="10">${txt}</text>`;
    const main = pts[f.mainIdx];
    const ticks = pts.map((p) => `<line x1="${sx(p.x)}" x2="${sx(p.x)}" y1="${H - B}" y2="${H - B + 3}" stroke="#4a5670"/>`).join("") + [main, last].filter((p, i, a) => a.indexOf(p) === i).map((p) => `<text x="${sx(p.x)}" y="${H - 4}" fill="#8b91a1" font-size="9" text-anchor="${p === last ? "end" : "middle"}">${esc(p.label)}</text>`).join("");
    return `<svg class="fc-fan" viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ vùng giá dự kiến">
<line x1="${sx(ax)}" x2="${sx(ax)}" y1="${T}" y2="${H - B}" stroke="#4a5670" stroke-dasharray="3 3"/>
<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#2a3040"/>
<polygon points="${band("hi80", "lo80")}" fill="rgba(240,185,11,.13)"/>
<polygon points="${band("hi50", "lo50")}" fill="rgba(240,185,11,.27)"/>
<polyline points="${mid}" fill="none" stroke="#f0b90b" stroke-width="1.4" stroke-dasharray="4 3"/>
<polyline points="${line}" fill="none" stroke="#e6e8ee" stroke-width="1.5"/>
<circle cx="${sx(ax)}" cy="${sy(base)}" r="3" fill="#f0b90b"/>
${tag(last.hi80, last.hi80.toFixed(1), "#26a69a")}${tag(last.mid, last.mid.toFixed(1), "#f0b90b")}${tag(last.lo80, last.lo80.toFixed(1), "#ef5350")}
<text x="${sx(ax) - 3}" y="${H - 4}" fill="#8b91a1" font-size="9" text-anchor="end">bây giờ</text>${ticks}
</svg>`;
  }

  function raceRow(side, r) {
    const w = Math.round(r.win * 100), l = Math.round(r.loss * 100), o = Math.max(0, 100 - w - l);
    return `<div class="fc-race-row"><div class="fc-race-lbl"><b class="${side === "BUY" ? "fc-up" : "fc-dn"}">${side}</b> TP $${r.tp}</div>
<div class="fc-bar"><i class="w" style="width:${w}%"></i><i class="l" style="width:${l}%"></i><i class="o" style="width:${o}%"></i></div>
<div class="fc-race-txt">thắng <b>${w}%</b> · thua ${l}%${o ? ` · chưa chạm ${o}%` : ""}</div></div>`;
  }

  /** Whole forecast panel. base = live XAU price; shift = XAU - PAXG for the history line. */
  function html(f, { base, shift = 0, tfLabel = "" } = {}) {
    if (!f) return "";
    base = Number.isFinite(base) ? base : f.lastClose + shift;
    const main = f.horizons[f.mainIdx];
    const days = Math.max(1, Math.round((f.to - f.from) / 86400e3));
    const trustCls = { "khá": "t-good", "trung bình": "t-mid", "thấp": "t-low" }[f.verdict.trust] || "t-low";
    const ev = f.eval;
    const hrs = f.hours;
    const ratio = (h) => (Number.isFinite(h.range) && hrs.avgRange ? h.range / hrs.avgRange : NaN);
    const parts = [];
    parts.push(`<div class="fc-card fc-head">
<div class="fc-title"><span>Dự báo ${esc(tfLabel)} · ${esc(f.feed || "Binance")}</span><span class="fc-trust ${trustCls}">Độ tin cậy hướng: ${esc(f.verdict.trust)}</span></div>
<p class="fc-range">Dải 10–90% · ${esc(main.label)} <b class="fc-num">${(base + main.q10).toFixed(1)} – ${(base + main.q90).toFixed(1)}</b><br><span class="fc-muted">50%: ${(base + main.q25).toFixed(1)} – ${(base + main.q75).toFixed(1)} · trung vị ${(base + main.median).toFixed(1)} (${sgn(main.median)}$)</span></p>
<p class="fc-verdict-txt">${esc(f.verdict.text)}.</p>
<p class="fc-muted fc-src">Mốc ${base.toFixed(2)} · đóng ${vn(f.to + TF_MS[f.tf])} VN<br>Đọc ${f.bars.toLocaleString("vi-VN")} nến (${days} ngày, ${vn(f.from, false)} → ${vn(f.to)}) · so với ${f.k} lần thị trường giống hiện tại nhất</p>
</div>`);
    parts.push(`<div class="fc-card">${fanSvg(f, base, shift)}<p class="fc-muted fc-legend">Đường trắng: giá gần đây · vàng đậm: 50% · vàng nhạt: phân vị 10–90% · nét đứt: trung vị</p></div>`);
    parts.push(`<div class="fc-sec">Vùng giá dự kiến</div><div class="fc-card fc-table">
<div class="fc-tr fc-th"><span>Sau</span><span>Tăng</span><span>Trung vị</span><span>Vùng 80%</span></div>
${f.horizons.map((h) => `<div class="fc-tr${h === main ? " fc-main" : ""}"><span>${esc(h.label)}</span><span class="${h.pUp >= 0.6 ? "fc-up" : h.pUp <= 0.4 ? "fc-dn" : ""}">${p0(h.pUp)}</span><span class="fc-num">${sgn(h.median)}$</span><span class="fc-num">${(base + h.q10).toFixed(1)}–${(base + h.q90).toFixed(1)}</span></div>`).join("")}
</div>`);
    parts.push(`<div class="fc-sec">Nếu vào lệnh ngay, SL $${f.race.BUY[0].sl} (trong ${esc(f.raceLabel)})</div><div class="fc-card">
${f.race.BUY.map((r) => raceRow("BUY", r)).join("")}${f.race.SELL.map((r) => raceRow("SELL", r)).join("")}
<p class="fc-muted fc-note">Tính theo ${f.k} lần giống nhất, đã gồm spread, SL và TP cùng nến tính thua. Dùng để xem TP $20 có thực tế không.${ev && ev.trades ? ` Thử lại: chỉ vào lệnh khi bên nào ≥55% thì thực tế thắng ${p0(ev.tradeWin)} (${ev.trades} lệnh, ${sgn(ev.tradeR, 2)}R/lệnh).` : ""}</p>
</div>`);
    if (ev)
      parts.push(`<div class="fc-sec">Thử lại trên quá khứ (${ev.tests} lần, dự báo ${esc(f.evalLabel)})</div><div class="fc-card fc-eval">
<div class="fc-kv"><span>Đoán đúng hướng</span><b class="${ev.dirAcc >= 0.54 ? "fc-up" : ev.dirAcc < 0.52 ? "fc-dn" : ""}">${p1(ev.dirAcc)}</b></div>
<div class="fc-kv"><span>Khi xác suất ≥60% / ≤40%</span><b>${p1(ev.confAcc)} <small>(${ev.confN} lần)</small></b></div>
<div class="fc-kv"><span>Giá thật nằm trong vùng 80%</span><b class="${Math.abs(ev.bandCover - 0.8) <= 0.06 ? "fc-up" : ""}">${p1(ev.bandCover)}</b></div>
<p class="fc-muted fc-note">Đoán bừa đúng 50%. Mỗi lần thử chỉ dùng dữ liệu trước thời điểm đó (${vn(ev.from, false)} → ${vn(ev.to, false)}). Vùng giá đáng tin hơn hướng: giá vàng ngắn hạn gần như ngẫu nhiên.</p>
</div>`);
    parts.push(`<div class="fc-sec">5 lần giống hiện tại nhất</div><div class="fc-card">
${f.analogs.map((a) => `<div class="fc-kv"><span>${vn(a.time)}</span><b class="${a.move >= 0 ? "fc-up" : "fc-dn"}">${esc(main.label)} sau: ${sgn(a.move)}$</b></div>`).join("")}
</div>`);
    parts.push(`<div class="fc-sec">Biên độ theo giờ (giờ VN)</div><div class="fc-card">
${hrs.next.map((h, i) => `<div class="fc-kv"><span>${i ? "" : "Giờ này · "}${h.hour}h</span><b>nến TB $${Number.isFinite(h.range) ? h.range.toFixed(2) : "--"} <small class="${ratio(h) >= 1.2 ? "fc-hot" : "fc-muted"}">(×${Number.isFinite(ratio(h)) ? ratio(h).toFixed(1) : "--"} so với TB)</small></b></div>`).join("")}
</div>`);
    parts.push(`<p class="fc-muted fc-foot">Cách tính: mỗi nến quá khứ được mô tả bằng động lượng, vị trí so với EMA20/50, vị trí trong biên 50 nến, độ biến động, thân nến và giờ trong ngày. App lấy ${f.k} lần giống nhất (không chồng lên nhau) và xem sau đó giá đi đâu, đã quy đổi theo ATR hiện tại ($${f.atr.toFixed(2)}). Dữ liệu ${esc(f.feed || "Binance")}. Không phải lời khuyên đầu tư.</p>`);
    return parts.join("\n");
  }

  // One line for the signal tab
  function miniText(f, base) {
    if (!f) return "";
    const m = f.horizons[f.mainIdx];
    return `${m.label} · dải 10–90% ${(base + m.q10).toFixed(1)} – ${(base + m.q90).toFixed(1)}`;
  }

  const api = { run, loadHistory, createService, createView, toText, html, miniText, fanSvg, prepare, neighbours, HISTORY_BARS, HORIZONS, TF_MS, DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.XauForecast = api;
})(typeof self !== "undefined" ? self : globalThis);
