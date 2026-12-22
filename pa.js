/*
 * Price Action module (pure: no network, no chrome.* APIs).
 * Bar patterns + swing structure + location, following the classic price action method:
 *   - trend from swing points (HH/HL = up, LH/LL = down) and the EMA20 slope, top-down H4 → H1 → entry TF
 *   - trade only at a location (support/resistance, swing, EMA20 pullback) in the direction of the higher TF
 *   - trigger = a reversal / continuation bar pattern that CLOSED on the entry TF
 *   - stop beyond the pattern; skip the trade when the stop needed is too wide
 * Loaded before engine.js (service worker, content script, phone app) and by tools/backtest.mjs.
 */
(function (root) {
  function ema(values, period) {
    if (!values.length) return [];
    const k = 2 / (period + 1);
    const out = [];
    let e = values[0];
    for (let i = 0; i < values.length; i++) {
      e = i === 0 ? values[0] : values[i] * k + e * (1 - k);
      out.push(e);
    }
    return out;
  }

  function atrOf(candles, period = 14) {
    if (!candles || candles.length < 2) return 2.5;
    let a = null;
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const pc = candles[i - 1].close;
      const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
      a = a === null ? tr : (a * (period - 1) + tr) / period;
    }
    return a || 2.5;
  }

  // Shape of one bar
  function shape(c) {
    const range = Math.max(1e-9, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    return {
      range,
      body,
      bodyPct: body / range,
      upper: c.high - Math.max(c.open, c.close),
      lower: Math.min(c.open, c.close) - c.low,
      closePos: (c.close - c.low) / range, // 0 = closed at the low, 1 = at the high
      bull: c.close > c.open,
      bear: c.close < c.open
    };
  }

  // Fractal swing points over closed bars: k bars on each side
  function swings(candles, k = 3, lookback = 120) {
    const highs = [];
    const lows = [];
    const start = Math.max(k, candles.length - lookback);
    for (let i = start; i < candles.length - k; i++) {
      let isH = true;
      let isL = true;
      for (let j = i - k; j <= i + k; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isH = false;
        if (candles[j].low <= candles[i].low) isL = false;
      }
      if (isH) highs.push({ i, price: candles[i].high, time: candles[i].time });
      if (isL) lows.push({ i, price: candles[i].low, time: candles[i].time });
    }
    return { highs, lows };
  }

  /**
   * Trend of one timeframe from its closed bars.
   * UP   = higher highs + higher lows (or price above a rising EMA20 when swings are mixed)
   * DOWN = lower highs + lower lows  (or price below a falling EMA20)
   */
  function trendOf(closed, { k = 3, label = "" } = {}) {
    if (!closed || closed.length < 25) {
      return { dir: "RANGE", label: "Thiếu dữ liệu", swing: "--", ema20: closed?.at(-1)?.close || 0, slope: 0, score: 0, highs: [], lows: [] };
    }
    const closes = closed.map((c) => c.close);
    const e20 = ema(closes, 20);
    const ema20 = e20.at(-1);
    const atr = atrOf(closed.slice(-60));
    const slope = (ema20 - e20[Math.max(0, e20.length - 6)]) / Math.max(0.01, atr); // ATRs per 5 bars
    const last = closed.at(-1).close;
    const { highs, lows } = swings(closed, k, 150);

    let swing = "--";
    let sDir = 0;
    if (highs.length >= 2 && lows.length >= 2) {
      const hh = highs.at(-1).price > highs.at(-2).price;
      const hl = lows.at(-1).price > lows.at(-2).price;
      swing = `${hh ? "HH" : "LH"}-${hl ? "HL" : "LL"}`;
      if (hh && hl) sDir = 1;
      else if (!hh && !hl) sDir = -1;
      // a close beyond the last swing breaks the structure (BOS) even before a new pivot forms
      if (last > highs.at(-1).price) {
        sDir = sDir < 0 ? 0 : 1;
        swing += " phá đỉnh";
      }
      if (last < lows.at(-1).price) {
        sDir = sDir > 0 ? 0 : -1;
        swing += " phá đáy";
      }
    }
    const eDir = last > ema20 && slope > 0.05 ? 1 : last < ema20 && slope < -0.05 ? -1 : 0;
    const score = sDir * 2 + eDir; // -3 .. +3
    const dir = score >= 2 ? "UP" : score <= -2 ? "DOWN" : score === 1 && eDir === 1 ? "UP" : score === -1 && eDir === -1 ? "DOWN" : "RANGE";
    const word = dir === "UP" ? "TĂNG" : dir === "DOWN" ? "GIẢM" : "ĐI NGANG";
    return {
      dir,
      label: `${label ? label + " " : ""}${word} (${swing}${eDir ? (eDir > 0 ? ", trên EMA20 dốc lên" : ", dưới EMA20 dốc xuống") : ", EMA20 phẳng"})`,
      swing,
      ema20,
      slope,
      score,
      atr,
      highs,
      lows
    };
  }

  // ==================== BAR PATTERNS ====================
  // Patterns completed by the LAST closed bar. Each: { side, code, name, strength 1-3, hi, lo }
  // (hi / lo = the pattern's extremes, the stop goes beyond them).
  function detectPatterns(closed, atr) {
    const n = closed.length;
    if (n < 12) return [];
    const out = [];
    const c = closed[n - 1];
    const p = closed[n - 2];
    const pp = closed[n - 3];
    const sc = shape(c);
    const sp = shape(p);
    const minRange = 0.6 * atr;
    const add = (side, code, name, strength, bars) =>
      out.push({ side, code, name, strength, hi: Math.max(...bars.map((b) => b.high)), lo: Math.min(...bars.map((b) => b.low)) });

    // 1. Pin bar: long tail (nose) rejecting a new low/high, body in the opposite third
    if (sc.range >= minRange) {
      const protrudesLow = c.low < Math.min(p.low, pp.low);
      const protrudesHigh = c.high > Math.max(p.high, pp.high);
      if (sc.lower >= 0.6 * sc.range && sc.closePos >= 0.6 && protrudesLow) {
        add("BUY", "PIN", "Pin bar tăng (râu dưới dài)", sc.lower >= 0.7 * sc.range ? 3 : 2, [c]);
      }
      if (sc.upper >= 0.6 * sc.range && sc.closePos <= 0.4 && protrudesHigh) {
        add("SELL", "PIN", "Pin bar giảm (râu trên dài)", sc.upper >= 0.7 * sc.range ? 3 : 2, [c]);
      }
    }

    // 2. Engulfing / outside bar (key reversal)
    if (sc.range >= minRange && sc.bodyPct >= 0.5) {
      if (sc.bull && sp.bear && c.close >= p.open && c.open <= p.close + 0.1 * atr && sc.body >= sp.body && sc.closePos >= 0.65) {
        const outside = c.high > p.high && c.low < p.low;
        add("BUY", outside ? "OUTSIDE" : "ENGULF", outside ? "Outside bar tăng (nhấn chìm cả nến trước)" : "Nhấn chìm tăng", outside ? 3 : 2, [c, p]);
      }
      if (sc.bear && sp.bull && c.close <= p.open && c.open >= p.close - 0.1 * atr && sc.body >= sp.body && sc.closePos <= 0.35) {
        const outside = c.high > p.high && c.low < p.low;
        add("SELL", outside ? "OUTSIDE" : "ENGULF", outside ? "Outside bar giảm (nhấn chìm cả nến trước)" : "Nhấn chìm giảm", outside ? 3 : 2, [c, p]);
      }
    }

    // 3. Two-bar reversal: strong trend bar, then an equally strong opposite bar that erases it
    if (sp.range >= minRange && sp.bodyPct >= 0.55 && sc.bodyPct >= 0.55 && sc.range >= 0.8 * sp.range) {
      if (sp.bear && sc.bull && c.close >= p.open - 0.2 * sp.range && Math.abs(c.low - p.low) <= 0.35 * sp.range) {
        add("BUY", "TBR", "Đảo chiều 2 nến tăng", 2, [c, p]);
      }
      if (sp.bull && sc.bear && c.close <= p.open + 0.2 * sp.range && Math.abs(c.high - p.high) <= 0.35 * sp.range) {
        add("SELL", "TBR", "Đảo chiều 2 nến giảm", 2, [c, p]);
      }
    }

    // 4. Three-bar reversal: the middle bar is the extreme, the third bar closes beyond it
    if (sc.bodyPct >= 0.5 && sc.range >= minRange) {
      if (pp.close < pp.open && p.low < pp.low && p.low < c.low && sc.bull && c.close > p.high && c.close > pp.close) {
        add("BUY", "3BR", "Đảo chiều 3 nến tăng", 2, [c, p, pp]);
      }
      if (pp.close > pp.open && p.high > pp.high && p.high > c.high && sc.bear && c.close < p.low && c.close < pp.close) {
        add("SELL", "3BR", "Đảo chiều 3 nến giảm", 2, [c, p, pp]);
      }
    }

    // 5. Trend bar failure: a strong bar broke the recent range, the next bar closes back beyond its open
    if (sp.bodyPct >= 0.6 && sp.range >= 0.9 * atr) {
      const before = closed.slice(n - 12, n - 2);
      const lowBefore = Math.min(...before.map((b) => b.low));
      const highBefore = Math.max(...before.map((b) => b.high));
      if (sp.bear && p.low < lowBefore && sc.bull && c.close > p.open) {
        add("BUY", "TBF", "Nến xu hướng giảm thất bại (phá đáy giả)", 3, [c, p]);
      }
      if (sp.bull && p.high > highBefore && sc.bear && c.close < p.open) {
        add("SELL", "TBF", "Nến xu hướng tăng thất bại (phá đỉnh giả)", 3, [c, p]);
      }
    }

    // 6. Inside bar breakout: mother bar, inside bar, then a trend bar closing beyond the mother
    const ib = shape(p);
    if (p.high <= pp.high && p.low >= pp.low && ib.range <= 0.8 * shape(pp).range && sc.bodyPct >= 0.5) {
      if (c.close > pp.high && sc.bull) add("BUY", "IB", "Phá vỡ Inside bar lên", 2, [c, p, pp]);
      if (c.close < pp.low && sc.bear) add("SELL", "IB", "Phá vỡ Inside bar xuống", 2, [c, p, pp]);
    }

    // 7. NR4/NR7 breakout: the narrowest bar of 7 (or 4), then a trend bar closing beyond it
    const ranges = closed.slice(n - 8, n - 1).map((b) => b.high - b.low);
    const pRange = p.high - p.low;
    const isNR7 = ranges.length === 7 && pRange <= Math.min(...ranges);
    const isNR4 = pRange <= Math.min(...ranges.slice(-4));
    if ((isNR7 || isNR4) && sc.bodyPct >= 0.55 && sc.range >= minRange) {
      const nm = isNR7 ? "NR7" : "NR4";
      if (sc.bull && c.close > p.high) add("BUY", "NR", `Phá vỡ nến hẹp ${nm} lên`, 1, [c, p]);
      if (sc.bear && c.close < p.low) add("SELL", "NR", `Phá vỡ nến hẹp ${nm} xuống`, 1, [c, p]);
    }

    // 8. Three-bar pullback (continuation): 3 bars against the trend, then a bar resuming it
    const b3 = closed.slice(n - 4, n - 1);
    if (sc.bodyPct >= 0.5 && b3.length === 3) {
      const lowerHighs = b3[1].high < b3[0].high && b3[2].high < b3[1].high;
      const higherLows = b3[1].low > b3[0].low && b3[2].low > b3[1].low;
      if (lowerHighs && sc.bull && c.close > p.high) add("BUY", "3PB", "Hồi 3 nến rồi tăng tiếp", 2, [c, ...b3]);
      if (higherLows && sc.bear && c.close < p.low) add("SELL", "3PB", "Hồi 3 nến rồi giảm tiếp", 2, [c, ...b3]);
    }

    return out.sort((a, b) => b.strength - a.strength);
  }

  // ==================== LOCATION ====================
  // Where the pattern formed: at a support/resistance, a swing, the EMA20 or a round number.
  function locationFor(side, pattern, ctx) {
    const { atr, ema20, zones = [], ltfSwings, htfSwings = [], roundStep = 25 } = ctx;
    const tol = Math.max(0.8, 0.35 * atr);
    const tip = side === "BUY" ? pattern.lo : pattern.hi;
    const hits = [];
    const near = (lvl) => Math.abs(tip - lvl) <= tol;
    const inZone = (z) => tip >= z.low - tol && tip <= z.high + tol;

    for (const z of zones) {
      if ((side === "BUY" && z.kind === "S") || (side === "SELL" && z.kind === "R")) {
        if (inZone(z)) hits.push({ w: 2, text: `${side === "BUY" ? "hỗ trợ" : "kháng cự"} ${z.low.toFixed(1)}-${z.high.toFixed(1)}` });
      }
    }
    for (const s of htfSwings) {
      if (near(s.price) && ((side === "BUY" && s.type === "L") || (side === "SELL" && s.type === "H"))) {
        hits.push({ w: 2, text: `${s.tf} swing ${s.type === "L" ? "đáy" : "đỉnh"} ${s.price.toFixed(1)}` });
        break;
      }
    }
    const pivots = side === "BUY" ? ltfSwings.lows : ltfSwings.highs;
    for (const s of pivots.slice(-6)) {
      if (near(s.price)) {
        hits.push({ w: 1, text: `${side === "BUY" ? "đáy" : "đỉnh"} cũ ${s.price.toFixed(1)}` });
        break;
      }
    }
    if (side === "BUY" ? pattern.lo <= ema20 + 0.2 * atr && pattern.hi > ema20 : pattern.hi >= ema20 - 0.2 * atr && pattern.lo < ema20) {
      hits.push({ w: 1, text: `chạm EMA20 ${ema20.toFixed(1)}` });
    }
    const rn = Math.round(tip / roundStep) * roundStep;
    if (Math.abs(tip - rn) <= tol) hits.push({ w: 1, text: `số tròn ${rn}` });

    const weight = hits.reduce((a, h) => a + h.w, 0);
    return { weight, hits };
  }

  // Nearest obstacle in the trade direction (for the room-to-target check)
  function roomTo(side, entry, ctx) {
    const { zones = [], ltfSwings, htfSwings = [] } = ctx;
    const levels = [];
    for (const z of zones) {
      if (side === "BUY" && z.kind === "R" && z.low > entry) levels.push(z.low);
      if (side === "SELL" && z.kind === "S" && z.high < entry) levels.push(z.high);
    }
    for (const s of [...(side === "BUY" ? ltfSwings.highs : ltfSwings.lows).slice(-8), ...htfSwings.filter((x) => x.type === (side === "BUY" ? "H" : "L"))]) {
      if (side === "BUY" && s.price > entry) levels.push(s.price);
      if (side === "SELL" && s.price < entry) levels.push(s.price);
    }
    if (!levels.length) return { dist: Infinity, level: null };
    const level = side === "BUY" ? Math.min(...levels) : Math.max(...levels);
    return { dist: Math.abs(level - entry), level };
  }

  // ==================== SCALPING RISK ====================
  // Stop from structure (beyond the pattern), kept inside [minSl, maxSl] USD.
  // Narrower than minSl → widened to minSl. Wider than maxSl → the trade is skipped.
  // tp1R / tp2R: targets in R. v3.7: TP1 0.9R (M5 with the quality filter: hit 60% on PAXG 2 years, only 55% on XAUUSDT 1 year)
  const RISK = { minSl: 5, maxSl: 10, maxTp: 20, tp1R: 0.9, tp2R: 2 };
  // M5 profile is evaluated separately. No change to the other timeframes.
  function riskFor(interval, overrides = {}) {
    const m5 = interval === "5m";
    return { ...RISK, tp1R: m5 ? 1 : RISK.tp1R, selective: m5, ...overrides };
  }

  function scalpRisk(side, entry, pattern, atr, risk = RISK) {
    const buf = Math.max(0.3, Math.min(1.2, 0.12 * atr));
    const stop = side === "BUY" ? pattern.lo - buf : pattern.hi + buf;
    const raw = side === "BUY" ? entry - stop : stop - entry;
    if (!(raw > 0)) return { ok: false, raw, why: "Giá đã vượt qua điểm dừng lỗ của mẫu nến" };
    if (raw > risk.maxSl) return { ok: false, raw, why: `Cần SL $${raw.toFixed(1)} > $${risk.maxSl}: mẫu nến quá dài cho scalping` };
    const slDist = Math.max(risk.minSl, raw);
    const tp1R = risk.tp1R ?? RISK.tp1R;
    const tp2Dist = Math.min(risk.maxTp, (risk.tp2R ?? RISK.tp2R) * slDist);
    const dir = side === "BUY" ? 1 : -1;
    return {
      ok: true,
      raw,
      slDist,
      sl: entry - dir * slDist,
      tp1: entry + dir * tp1R * slDist,
      tp2: entry + dir * tp2Dist
    };
  }

  /**
   * Full price action read for the entry timeframe.
   * input: { ltfClosed, h1Closed, h4Closed, livePrice, atr, zones, killzone, opts }
   * returns { trends, patterns, best (setup or null), notes, score }
   */
  // refPrice: price the decision is made at (open of the bar after the signal bar): keeps the
  // entry fixed for the whole bar while the live price moves, exactly like the backtest.
  function analyze({ ltfClosed, h1Closed, h4Closed, livePrice, refPrice = livePrice, atr, zones = [], killzone, interval = "5m", opts = {} }) {
    // Defaults chosen with tools/backtest.mjs (PAXG M5 1 year, conservative fills): stop entry,
    // H4 and H1 in the same direction, at a location; two-bar reversal, inside-bar breakout and trend-bar failure only shown (lost in the backtest).
    // v3.7 quality filter (chosen on PAXG M5 2 years: win 54% → 58% at 1R). On XAUUSDT, closer to
    // real gold, it does not raise the win rate (55% either way): it halves the trades and cuts drawdown 38R → 24R.
    //   the H1 trend is complete (swing structure AND a sloped EMA20 the same way), the signal bar closed
    //   on the trend side of the entry-TF EMA20, and no trade in the late US session (12:00-19:00 New York).
    const o = { requireLocation: true, requireTrend: "both", minRoomR: 0, entry: "stop", skipCodes: ["TBR", "IB", "TBF"], quality: true, avoidKz: ["LATE_US"], ...riskFor(interval, opts) };
    const h4 = trendOf(h4Closed, { k: 2, label: "H4" });
    const h1 = h1Closed && h1Closed.length >= 25 ? trendOf(h1Closed, { k: 2, label: "H1" }) : null;
    const TFN = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4" };
    const ltf = trendOf(ltfClosed, { k: 3, label: TFN[interval] || interval.toUpperCase() });
    const ltfSwings = swings(ltfClosed, 3, 150);
    const htfSwings = [];
    for (const [tf, tr] of [["H1", h1], ["H4", h4]]) {
      if (!tr) continue;
      for (const s of tr.highs.slice(-4)) htfSwings.push({ tf, type: "H", price: s.price });
      for (const s of tr.lows.slice(-4)) htfSwings.push({ tf, type: "L", price: s.price });
    }
    const ctx = { atr, ema20: ltf.ema20, zones, ltfSwings, htfSwings };

    // Top-down bias: H4 sets the direction, H1 confirms it
    const dirVal = (t) => (!t ? 0 : t.dir === "UP" ? 1 : t.dir === "DOWN" ? -1 : 0);
    const biasScore = 2 * dirVal(h4) + 2 * dirVal(h1) + dirVal(ltf);
    const bias = biasScore >= 2 ? "BUY" : biasScore <= -2 ? "SELL" : null;
    const trendFor = (side) => {
      const s = side === "BUY" ? 1 : -1;
      if (o.requireTrend === "h4") return dirVal(h4) === s;
      if (o.requireTrend === "h1") return (h1 ? dirVal(h1) : dirVal(h4)) === s && dirVal(h4) !== -s;
      if (o.requireTrend === "both") return dirVal(h4) === s && (h1 ? dirVal(h1) === s : true);
      if (o.requireTrend === "bias") return bias === side;
      return true;
    };

    const patterns = detectPatterns(ltfClosed, atr);
    const candidates = [];
    for (const pat of patterns) {
      const loc = locationFor(pat.side, pat, ctx);
      const withTrend = trendFor(pat.side);
      // Stop entry a little beyond the pattern (buy stop above its high / sell stop below its low);
      // when price is already past that point the order would fill at once, at the market.
      let entry = refPrice;
      if (o.entry === "stop") {
        const buf = Math.max(0.2, 0.05 * atr);
        entry = pat.side === "BUY" ? Math.max(pat.hi + buf, refPrice) : Math.min(pat.lo - buf, refPrice);
      }
      const risk = scalpRisk(pat.side, entry, pat, atr, o);
      const room = roomTo(pat.side, entry, ctx);
      const notes = [];
      let ok = true;
      if (!withTrend) {
        ok = false;
        notes.push(`Ngược xu hướng ${o.requireTrend === "h4" ? "H4" : "H1/H4"}`);
      }
      if (o.requireLocation && loc.weight === 0) {
        ok = false;
        notes.push("Không ở vùng hỗ trợ/kháng cự/EMA20");
      }
      if (o.quality) {
        if (interval === "5m" && o.selective && !(atr >= 2 && atr < 5)) {
          ok = false;
          notes.push(`ATR M5 $${atr.toFixed(2)} ngoài khoảng từ $2 đến dưới $5`);
        }
        if (interval === "5m" && !h1) {
          ok = false;
          notes.push("Chưa đủ 25 nến H1 đã đóng để xác nhận xu hướng");
        }
        const s = pat.side === "BUY" ? 1 : -1;
        const ref = h1 || h4;
        if (s * ref.score < 3) {
          ok = false;
          notes.push(`${h1 ? "H1" : "H4"} chưa đủ mạnh (cần cả đỉnh-đáy lẫn EMA20 cùng chiều ${pat.side === "BUY" ? "tăng" : "giảm"})`);
        }
        const sig = ltfClosed.at(-1);
        if (s * (sig.close - ltf.ema20) < 0) {
          ok = false;
          notes.push(`Nến tín hiệu đóng ${pat.side === "BUY" ? "dưới" : "trên"} EMA20: chưa quay lại theo xu hướng`);
        }
        if (killzone && o.avoidKz.includes(killzone.code)) {
          ok = false;
          notes.push("Phiên cuối Mỹ (23h-6h VN): tỉ lệ thắng thấp trong backtest, bỏ qua");
        }
      }
      if (o.skipCodes.includes(pat.code)) {
        ok = false;
        notes.push("Mẫu này lỗ trong backtest: chỉ tham khảo");
      }
      if (!risk.ok) {
        ok = false;
        notes.push(risk.why);
      } else if (pat.side === "BUY" ? livePrice <= risk.sl : livePrice >= risk.sl) {
        ok = false;
        notes.push(`Giá đã phá ${pat.side === "BUY" ? "đáy" : "đỉnh"} mẫu nến (qua mức SL): mẫu nến hỏng`);
      } else {
        if (room.dist < o.minRoomR * risk.slDist) ok = false;
        if (room.dist < Math.abs(risk.tp1 - entry)) {
          notes.push(`Có cản ${room.level.toFixed(1)} trước TP1 (cách $${room.dist.toFixed(1)})`);
        }
      }
      const score = pat.strength + Math.min(3, loc.weight) + (withTrend ? 2 : 0) + (killzone?.isKillzone ? 1 : 0);
      const entryType = o.entry === "stop" && entry !== refPrice ? "STOP" : "MARKET";
      // the stop level was already crossed by the live price: the order is (or would be) filled
      const triggered = entryType === "STOP" && (pat.side === "BUY" ? livePrice >= entry : livePrice <= entry);
      candidates.push({ ...pat, entry, entryType, triggered, loc, withTrend, risk, room, notes, ok, score });
    }
    candidates.sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score);
    const best = candidates.find((c) => c.ok) || null;
    return { trends: { h4, h1, ltf }, bias, biasScore, patterns: candidates, best, ltfSwings, htfSwings,
      risk: { minSl: o.minSl, maxSl: o.maxSl, maxTp: o.maxTp, tp1R: o.tp1R, tp2R: o.tp2R } };
  }

  const api = { ema, atrOf, shape, swings, trendOf, detectPatterns, locationFor, roomTo, scalpRisk, analyze, RISK, riskFor };
  root.XauPA = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
