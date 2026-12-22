/*
 * XAUUSD analysis engine (pure: no network, no chrome.* APIs).
 * Loaded by the service worker via importScripts() and by tools/backtest.mjs via require(),
 * so the live extension and the backtest run exactly the same logic.
 */
(function (root) {
  const Shared = root.XauShared || (typeof require === "function" ? require("./shared.js") : null);
  const PA = root.XauPA || (typeof require === "function" ? require("./pa.js") : null);

  // ==================== TECHNICAL INDICATORS ====================
  function calcEMA(values, period) {
    if (!values || values.length === 0) return [0];
    if (values.length < period) return new Array(values.length).fill(values.at(-1));
    const k = 2 / (period + 1);
    let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
    const result = new Array(period - 1).fill(ema);
    result.push(ema);
    for (let i = period; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      result.push(ema);
    }
    return result;
  }

  function calcRSI(values, period = 14) {
    if (!values || values.length <= period) return 50;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = values[i] - values[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < values.length; i++) {
      const diff = values[i] - values[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
  }

  function calcATR(candles, period = 14) {
    if (!candles || candles.length <= period) return 2.5;
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const { high, low } = candles[i];
      const prevClose = candles[i - 1].close;
      trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
    }
    let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < trs.length; i++) {
      atr = (atr * (period - 1) + trs[i]) / period;
    }
    return atr;
  }

  // Stop-loss distance bounds that scale with volatility (ATR of the execution TF)
  function clampSlDist(slDist, atr) {
    const minDist = 1.5;
    const maxDist = Math.max(30, 3 * (Number(atr) || 0));
    return Math.min(maxDist, Math.max(minDist, slDist));
  }

  // ==================== ICT KILLZONES & ASIAN RANGE ====================
  // ICT sessions are defined in New York time, so they follow US/UK daylight saving
  // automatically (a fixed UTC table drifts by one hour for ~8 months a year).
  //   Asian 19:00-02:00 | London KZ 02:00-05:00 | Pre-NY 05:00-07:00
  //   NY KZ 07:00-10:30 | London Close 10:30-12:00 | Late US 12:00-19:00   (New York time)
  function evaluateKillzone(nowMs = Date.now()) {
    const m = Shared.nyClock(nowMs).minutes;
    const vnHour = (new Date(nowMs).getUTCHours() + 7) % 24;
    const H = 60;

    if (m >= 19 * H || m < 2 * H) {
      return { code: "ASIAN", label: "🌙 Phiên Á (Tích lũy)", isKillzone: false, bonus: 0, vnHour };
    }
    if (m < 5 * H) {
      return { code: "LONDON_KZ", label: "🔥 London Killzone", isKillzone: true, bonus: 0.8, vnHour };
    }
    if (m < 7 * H) {
      return { code: "PRE_NY", label: "⏳ Chờ Phiên Mỹ", isKillzone: false, bonus: 0.2, vnHour };
    }
    if (m < 10 * H + 30) {
      return { code: "NY_KZ", label: "🔥 New York Killzone", isKillzone: true, bonus: 0.9, vnHour };
    }
    if (m < 12 * H) {
      return { code: "LC_KZ", label: "⚡ London Close KZ", isKillzone: true, bonus: 0.5, vnHour };
    }
    return { code: "LATE_US", label: "💤 Cuối Mỹ (Vol thấp)", isKillzone: false, bonus: -0.3, vnHour };
  }

  // Asian range = 19:00 → 02:00 New York of the latest (or the previous) Asian session
  function computeAsianRange(candles) {
    if (!candles || candles.length < 10) return null;
    const latestTime = candles.at(-1).time;
    const nyMinutes = Shared.nyClock(latestTime).minutes;
    const nyMidnight = Shared.nyDayStartUtc(latestTime);
    const HOUR = 3600 * 1000;
    let sessionStart = nyMinutes >= 19 * 60 ? nyMidnight + 19 * HOUR : nyMidnight - 5 * HOUR;
    const inSession = (c) => c.time >= sessionStart && c.time < sessionStart + 7 * HOUR;
    let asianBars = candles.filter(inSession);

    if (asianBars.length < 2) {
      sessionStart -= 24 * HOUR;
      asianBars = candles.filter(inSession);
    }
    if (asianBars.length < 2) return null;

    return {
      high: Math.max(...asianBars.map((c) => c.high)),
      low: Math.min(...asianBars.map((c) => c.low))
    };
  }

  // ==================== ANTI-REPAINT STRUCTURE & LIQUIDITY SWEEP ====================
  function detectStructureClosed(closedCandles, ema21, ema50) {
    if (closedCandles.length < 30) {
      return {
        bias: ema21 >= ema50 ? "BULLISH" : "BEARISH",
        label: ema21 >= ema50 ? "XU HƯỚNG TĂNG" : "XU HƯỚNG GIẢM",
        swingHigh: closedCandles.at(-1)?.high || 0,
        swingLow: closedCandles.at(-1)?.low || 0
      };
    }

    const prevWin = closedCandles.slice(-30, -14);
    const recentWin = closedCandles.slice(-14);

    const prevHigh = Math.max(...prevWin.map((c) => c.high));
    const prevLow = Math.min(...prevWin.map((c) => c.low));
    const recentHigh = Math.max(...recentWin.map((c) => c.high));
    const recentLow = Math.min(...recentWin.map((c) => c.low));
    const lastClose = closedCandles.at(-1).close;

    if (lastClose > prevHigh || (recentHigh > prevHigh && recentLow >= prevLow && ema21 > ema50)) {
      return { bias: "BULLISH", label: "BOS TĂNG", swingHigh: recentHigh, swingLow: recentLow };
    }
    if (lastClose < prevLow || (recentLow < prevLow && recentHigh <= prevHigh && ema21 < ema50)) {
      return { bias: "BEARISH", label: "BOS GIẢM", swingHigh: recentHigh, swingLow: recentLow };
    }
    if (recentHigh > prevHigh && lastClose < recentLow) {
      return { bias: "BEARISH", label: "CHoCH GIẢM", swingHigh: recentHigh, swingLow: recentLow };
    }
    if (recentLow < prevLow && lastClose > recentHigh) {
      return { bias: "BULLISH", label: "CHoCH TĂNG", swingHigh: recentHigh, swingLow: recentLow };
    }

    return {
      bias: ema21 >= ema50 ? "BULLISH" : "BEARISH",
      label: ema21 >= ema50 ? "XU HƯỚNG TĂNG" : "XU HƯỚNG GIẢM",
      swingHigh: recentHigh,
      swingLow: recentLow
    };
  }

  function detectLiquiditySweep(closedCandles, atr, asianRange, killzone) {
    if (closedCandles.length < 22) {
      return { type: "NONE", label: "Chưa quét TK", scoreSide: null, bonus: 0 };
    }

    const poolWindow = closedCandles.slice(-26, -5);
    const recentBars = closedCandles.slice(-5);
    const lastClosed = closedCandles.at(-1);

    const poolHigh = Math.max(...poolWindow.map((c) => c.high));
    const poolLow = Math.min(...poolWindow.map((c) => c.low));
    const checkAsian = asianRange && killzone.code !== "ASIAN";

    for (let i = recentBars.length - 1; i >= 0; i--) {
      const bar = recentBars[i];
      if (checkAsian && bar.low < asianRange.low - 0.04 * atr && bar.close > asianRange.low && lastClosed.close >= asianRange.low) {
        return {
          type: "BULL_SWEEP",
          label: `Quét đáy Á (${asianRange.low.toFixed(1)})`,
          scoreSide: "BUY",
          bonus: killzone.isKillzone ? 1.8 : 1.2,
          sweptLevel: asianRange.low
        };
      }
      if (bar.low < poolLow - 0.05 * atr && bar.close > poolLow && lastClosed.close >= poolLow) {
        return {
          type: "BULL_SWEEP",
          label: `Quét SSL (${poolLow.toFixed(1)})`,
          scoreSide: "BUY",
          bonus: killzone.isKillzone ? 1.5 : 1.0,
          sweptLevel: poolLow
        };
      }
    }

    for (let i = recentBars.length - 1; i >= 0; i--) {
      const bar = recentBars[i];
      if (checkAsian && bar.high > asianRange.high + 0.04 * atr && bar.close < asianRange.high && lastClosed.close <= asianRange.high) {
        return {
          type: "BEAR_SWEEP",
          label: `Quét đỉnh Á (${asianRange.high.toFixed(1)})`,
          scoreSide: "SELL",
          bonus: killzone.isKillzone ? 1.8 : 1.2,
          sweptLevel: asianRange.high
        };
      }
      if (bar.high > poolHigh + 0.05 * atr && bar.close < poolHigh && lastClosed.close <= poolHigh) {
        return {
          type: "BEAR_SWEEP",
          label: `Quét BSL (${poolHigh.toFixed(1)})`,
          scoreSide: "SELL",
          bonus: killzone.isKillzone ? 1.5 : 1.0,
          sweptLevel: poolHigh
        };
      }
    }

    const nearEqHigh = Math.abs(lastClosed.high - poolHigh) <= 0.15 * atr;
    const nearEqLow = Math.abs(lastClosed.low - poolLow) <= 0.15 * atr;
    if (nearEqHigh || nearEqLow) {
      return {
        type: "INDUCEMENT",
        label: nearEqHigh ? "Sát EQH (Coi chừng quét)" : "Sát EQL (Coi chừng quét)",
        scoreSide: null,
        bonus: 0
      };
    }

    return { type: "NONE", label: "Chưa có Sweep mới", scoreSide: null, bonus: 0 };
  }

  // ==================== ANTI-REPAINT SMC (CLOSED CANDLES ONLY) ====================
  function detectSMCClosed(closedCandles, livePrice, atr) {
    const bullishFVGs = [];
    const bearishFVGs = [];
    const bullishOBs = [];
    const bearishOBs = [];
    const n = closedCandles.length;

    // 1. Fair Value Gaps: filter out fully mitigated historical FVGs while preserving active reaction on last 2 bars
    for (let i = Math.max(2, n - 80); i < n; i++) {
      const c0 = closedCandles[i - 2];
      const c1 = closedCandles[i - 1];
      const c2 = closedCandles[i];

      // Bullish FVG
      if (c2.low > c0.high && c2.low - c0.high >= 0.12 * atr && c1.close > c1.open) {
        let invalidated = false;
        for (let j = i + 1; j < n; j++) {
          const isActiveReactionBar = j >= n - 2;
          if (isActiveReactionBar ? closedCandles[j].close < c0.high : closedCandles[j].low <= c0.high) {
            invalidated = true;
            break;
          }
        }
        if (!invalidated && c0.high <= livePrice + 0.4 * atr) {
          bullishFVGs.push({
            type: "Bull FVG",
            bottom: c0.high,
            top: c2.low,
            mid: (c0.high + c2.low) / 2,
            inZone: livePrice >= c0.high - 0.15 * atr && livePrice <= c2.low + 0.25 * atr
          });
        }
      }

      // Bearish FVG
      if (c2.high < c0.low && c0.low - c2.high >= 0.12 * atr && c1.close < c1.open) {
        let invalidated = false;
        for (let j = i + 1; j < n; j++) {
          const isActiveReactionBar = j >= n - 2;
          if (isActiveReactionBar ? closedCandles[j].close > c0.low : closedCandles[j].high >= c0.low) {
            invalidated = true;
            break;
          }
        }
        if (!invalidated && c0.low >= livePrice - 0.4 * atr) {
          bearishFVGs.push({
            type: "Bear FVG",
            bottom: c2.high,
            top: c0.low,
            mid: (c2.high + c0.low) / 2,
            inZone: livePrice <= c0.low + 0.15 * atr && livePrice >= c2.high - 0.25 * atr
          });
        }
      }
    }

    // 2. Unbroken Order Blocks on Closed Candles
    for (let i = Math.max(3, n - 80); i < n - 2; i++) {
      const ob = closedCandles[i];
      const n1 = closedCandles[i + 1];
      const n2 = closedCandles[i + 2];

      // Bullish OB
      const bullDisp = Math.max(n1.close, n2.close) - ob.high;
      if (ob.close < ob.open && n1.close > ob.open && bullDisp >= 0.55 * atr) {
        let broken = false;
        for (let j = i + 2; j < n; j++) {
          if (closedCandles[j].close < ob.low) {
            broken = true;
            break;
          }
        }
        if (!broken && ob.low <= livePrice + 0.35 * atr) {
          const top = Math.max(ob.open, ob.close);
          bullishOBs.push({
            type: "Bull OB",
            bottom: ob.low,
            top,
            mid: (ob.low + top) / 2,
            inZone: livePrice >= ob.low - 0.12 * atr && livePrice <= top + 0.35 * atr
          });
        }
      }

      // Bearish OB
      const bearDisp = ob.low - Math.min(n1.close, n2.close);
      if (ob.close > ob.open && n1.close < ob.open && bearDisp >= 0.55 * atr) {
        let broken = false;
        for (let j = i + 2; j < n; j++) {
          if (closedCandles[j].close > ob.high) {
            broken = true;
            break;
          }
        }
        if (!broken && ob.high >= livePrice - 0.35 * atr) {
          const bottom = Math.min(ob.open, ob.close);
          bearishOBs.push({
            type: "Bear OB",
            bottom,
            top: ob.high,
            mid: (bottom + ob.high) / 2,
            inZone: livePrice <= ob.high + 0.12 * atr && livePrice >= bottom - 0.35 * atr
          });
        }
      }
    }

    const sortNearest = (arr) => arr.sort((a, b) => Math.abs(livePrice - a.mid) - Math.abs(livePrice - b.mid));

    sortNearest(bullishOBs);
    sortNearest(bearishOBs);
    sortNearest(bullishFVGs);
    sortNearest(bearishFVGs);
    return {
      nearestBullOB: bullishOBs[0] || null,
      nearestBearOB: bearishOBs[0] || null,
      nearestBullFVG: bullishFVGs[0] || null,
      nearestBearFVG: bearishFVGs[0] || null,
      // every unbroken zone, nearest first (support / resistance map)
      all: { bullOBs: bullishOBs, bearOBs: bearishOBs, bullFVGs: bullishFVGs, bearFVGs: bearishFVGs }
    };
  }

  // ==================== SUPPORT / RESISTANCE MAP ====================
  const TF_NAME = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4" };
  const tfName = (interval) => TF_NAME[interval] || String(interval).toUpperCase();
  const TF_MS = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "4h": 14400e3 };
  const HOUR_MS = 3600e3;

  // Fractal swing points: a high (low) that no bar within k bars on either side exceeds
  function findPivots(candles, k, lookback) {
    const out = [];
    const n = candles.length;
    for (let i = Math.max(k, n - lookback); i < n - k; i++) {
      const c = candles[i];
      let isHigh = true;
      let isLow = true;
      for (let j = i - k; j <= i + k && (isHigh || isLow); j++) {
        if (j === i) continue;
        if (candles[j].high >= c.high) isHigh = false;
        if (candles[j].low <= c.low) isLow = false;
      }
      if (isHigh) out.push({ type: "high", price: c.high, time: c.time });
      if (isLow) out.push({ type: "low", price: c.low, time: c.time });
    }
    return out;
  }

  // Gold's trading day runs 18:00 → 17:00 New York: shift by 7 h so it maps to one NY date
  const tradingDayKey = (t) => Shared.nyDayStartUtc(t + 7 * HOUR_MS);

  // High/low of the previous and current trading day, plus the average daily range
  function computeDailyLevels(ltfClosed, h4Closed) {
    const group = (candles) => {
      const days = new Map();
      for (const c of candles) {
        const k = tradingDayKey(c.time);
        const d = days.get(k);
        if (d) {
          d.high = Math.max(d.high, c.high);
          d.low = Math.min(d.low, c.low);
          d.bars++;
        } else days.set(k, { key: k, high: c.high, low: c.low, first: c.time, bars: 1 });
      }
      return Array.from(days.values()).sort((a, b) => a.key - b.key);
    };
    if (!ltfClosed.length) return null;
    const ltfDays = group(ltfClosed);
    // The LTF window must cover the whole previous day (M1/M5 windows are shorter than a day)
    const prevCovered = ltfDays.length >= 3 || (ltfDays.length === 2 && ltfDays[0].first <= ltfDays[0].key + 2 * HOUR_MS);
    const days = prevCovered || !h4Closed.length ? ltfDays : group(h4Closed);
    if (days.length < 2) return null;
    const today = days.at(-1);
    const prev = days.at(-2);
    const hist = days.slice(Math.max(0, days.length - 11), -1).filter((d) => d.bars >= 3);
    const adr = hist.length ? hist.reduce((a, d) => a + (d.high - d.low), 0) / hist.length : null;
    return { pdh: prev.high, pdl: prev.low, todayHigh: today.high, todayLow: today.low, adr };
  }

  /**
   * Builds support / resistance zones by merging every level source that lines up:
   * swing points (execution TF and H4), order blocks and FVGs (both TFs), previous-day
   * high/low, the Asian range and round numbers. Strength = weight of the sources + reactions.
   */
  function computeKeyLevels({ ltfClosed, h4Closed, livePrice, atr, h4Atr, smc, h4Smc, asianRange, daily, interval }) {
    const tf = tfName(interval);
    const range = 10 * atr;
    const cands = [];
    const add = (low, high, weight, label) => {
      if (!(high >= low) || !Number.isFinite(low)) return;
      if (high < livePrice - range || low > livePrice + range) return;
      cands.push({ low, high, mid: (low + high) / 2, weight, labels: [label] });
    };

    const pw = 0.25 * atr;
    for (const p of findPivots(ltfClosed, 3, 220)) {
      if (p.type === "high") add(p.price - pw, p.price, 1.0, `Đỉnh swing ${tf}`);
      else add(p.price, p.price + pw, 1.0, `Đáy swing ${tf}`);
    }
    if (String(interval) !== "4h") {
      const hw = Math.max(pw, 0.12 * h4Atr);
      for (const p of findPivots(h4Closed, 2, 120)) {
        if (p.type === "high") add(p.price - hw, p.price, 2.0, "Đỉnh swing H4");
        else add(p.price, p.price + hw, 2.0, "Đáy swing H4");
      }
      for (const z of [...h4Smc.all.bullOBs, ...h4Smc.all.bearOBs]) add(z.bottom, z.top, 2.6, z.type + " H4");
      for (const z of [...h4Smc.all.bullFVGs, ...h4Smc.all.bearFVGs]) add(z.bottom, z.top, 1.5, z.type + " H4");
    }
    for (const z of [...smc.all.bullOBs, ...smc.all.bearOBs]) add(z.bottom, z.top, 1.6, `${z.type} ${tf}`);
    for (const z of [...smc.all.bullFVGs, ...smc.all.bearFVGs]) add(z.bottom, z.top, 1.0, `${z.type} ${tf}`);
    if (daily) {
      add(daily.pdh - 0.2 * atr, daily.pdh, 2.0, "Đỉnh hôm qua (PDH)");
      add(daily.pdl, daily.pdl + 0.2 * atr, 2.0, "Đáy hôm qua (PDL)");
    }
    if (asianRange) {
      add(asianRange.high - 0.15 * atr, asianRange.high, 1.2, "Đỉnh phiên Á");
      add(asianRange.low, asianRange.low + 0.15 * atr, 1.2, "Đáy phiên Á");
    }
    for (let r = Math.ceil((livePrice - range) / 50) * 50; r <= livePrice + range; r += 50) {
      add(r - 0.1 * atr, r + 0.1 * atr, 0.7, `Mốc tâm lý ${r}`);
    }

    // Merge sources that sit on the same price area
    cands.sort((a, b) => a.mid - b.mid);
    const zones = [];
    for (const c of cands) {
      const z = zones.at(-1);
      if (z && (c.low <= z.high || c.mid - z.wmid <= 0.45 * atr)) {
        z.wsum += c.mid * c.weight;
        z.weight += c.weight;
        z.wmid = z.wsum / z.weight;
        z.low = Math.min(z.low, c.low);
        z.high = Math.max(z.high, c.high);
        z.labels.push(...c.labels);
      } else {
        zones.push({ low: c.low, high: c.high, weight: c.weight, wsum: c.mid * c.weight, wmid: c.mid, labels: [...c.labels] });
      }
    }

    const recent = ltfClosed.slice(-150);
    const result = { supports: [], resistances: [], inside: null };
    for (const z of zones) {
      // keep wide clusters tradable: at most 1.6 ATR around the weighted centre
      z.low = Math.max(z.low, z.wmid - 0.8 * atr);
      z.high = Math.min(z.high, z.wmid + 0.8 * atr);
      // Reactions: bars that poked into the zone and closed back out of it.
      // `pokes` (every such bar) feeds the strength the backtest was run with; `touches`
      // (pokes at least 5 bars apart, one per visit) is the number shown to the trader.
      let pokes = 0;
      let touches = 0;
      let lastPoke = -99;
      recent.forEach((b, i) => {
        const bounced =
          (b.low <= z.high && b.low >= z.low - 0.1 * atr && b.close > z.high) ||
          (b.high >= z.low && b.high <= z.high + 0.1 * atr && b.close < z.low);
        if (bounced) {
          pokes++;
          if (i - lastPoke >= 5) touches++;
          lastPoke = i;
        }
      });
      const counts = {};
      for (const l of z.labels) counts[l] = (counts[l] || 0) + 1;
      const labels = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([l, n]) => (n > 1 ? `${l} ×${n}` : l));
      const strength = z.weight + 0.4 * Math.min(4, pokes);
      const zone = {
        low: z.low,
        high: z.high,
        mid: (z.low + z.high) / 2,
        strength: Number(strength.toFixed(2)),
        stars: strength >= 5 ? 3 : strength >= 2.8 ? 2 : 1,
        touches,
        labels: labels.slice(0, 4)
      };
      if (z.high < livePrice - 0.05 * atr) {
        zone.dist = livePrice - z.high;
        zone.kind = "support";
        result.supports.push(zone);
      } else if (z.low > livePrice + 0.05 * atr) {
        zone.dist = z.low - livePrice;
        zone.kind = "resistance";
        result.resistances.push(zone);
      } else if (!result.inside || zone.strength > result.inside.strength) {
        zone.dist = 0;
        zone.kind = "inside";
        result.inside = zone;
      }
      zone.distAtr = zone.dist / atr;
    }
    result.supports.sort((a, b) => b.high - a.high);
    result.resistances.sort((a, b) => a.low - b.low);
    result.supports = result.supports.slice(0, 5);
    result.resistances = result.resistances.slice(0, 5);
    return result;
  }

  /**
   * Pending-order plans at the best support (BUY LIMIT) and resistance (SELL LIMIT) within reach.
   * Entry at the zone's near edge, stop beyond the far edge, targets at 1R / 2R like the market setup.
   */
  function buildLimitPlans({ levels, livePrice, atr, h4Bull, ltfBull, interval, nowMs, opts = {} }) {
    // Defaults chosen with tools/backtest.mjs --limits (edge/mid/deep × 0.3/0.6 ATR, M15/H1/H4)
    const entryMode = opts.entry || "edge"; // edge | mid | deep (where inside the zone the order sits)
    const slBuf = opts.slBuf ?? 0.6; // ATR beyond the far edge of the zone
    const tfMs = TF_MS[interval] || 900e3;
    const validMs = Math.min(72 * HOUR_MS, Math.max(6 * HOUR_MS, 24 * tfMs));
    const plans = [];

    for (const side of ["BUY", "SELL"]) {
      const buy = side === "BUY";
      const pool = (buy ? levels.supports : levels.resistances).filter((z) => z.distAtr >= 0.3 && z.distAtr <= 5);
      if (!pool.length) continue;
      const zone = pool.reduce((best, z) => (z.strength - 0.45 * z.distAtr > best.strength - 0.45 * best.distAtr ? z : best));

      const near = buy ? zone.high : zone.low;
      const far = buy ? zone.low : zone.high;
      const entry = entryMode === "mid" ? zone.mid : entryMode === "deep" ? far + (near - far) * 0.15 : near;
      const stopRef = buy ? zone.low - slBuf * atr : zone.high + slBuf * atr;
      let slDist = clampSlDist(Math.max(Math.abs(entry - stopRef), 0.8 * atr), atr);
      // Scalping risk ($5-10 stop, TP max $20): a zone that needs a wider stop is not offered
      const scalp = opts.scalp;
      let slInsideZone = false;
      if (scalp) {
        const raw = Math.abs(entry - (buy ? zone.low - Math.max(0.5, 0.1 * atr) : zone.high + Math.max(0.5, 0.1 * atr)));
        slInsideZone = raw > scalp.maxSl;
        slDist = Math.min(scalp.maxSl, Math.max(scalp.minSl, raw));
      }
      const sl = buy ? entry - slDist : entry + slDist;
      const tp1 = buy ? entry + slDist : entry - slDist;
      const tp2Dist = scalp ? Math.min(scalp.maxTp, 2 * slDist) : 2 * slDist;
      const tp2 = buy ? entry + tp2Dist : entry - tp2Dist;

      // The first opposite zone between entry and TP1 caps the move
      const opp = buy ? levels.resistances : levels.supports;
      const blocker = opp.find((z) => (buy ? z.low > entry && z.low < tp1 : z.high < entry && z.high > tp1)) ||
        (levels.inside && (buy ? levels.inside.low > entry && levels.inside.low < tp1 : levels.inside.high < entry && levels.inside.high > tp1)
          ? levels.inside
          : null);
      const withTrend = buy === h4Bull;
      const ltfAligned = buy === ltfBull;
      // Backtest (PAXG, 12/2026): only "with H4 + execution TF aligned" came out positive (H1);
      // limits against H4 lost on every timeframe.
      const grade = withTrend && ltfAligned ? "A" : withTrend ? "B" : "C";
      const tfU = tfName(interval);

      const notes = [];
      if (scalp) {
        // Price action: a zone is where to WAIT for a pattern, not where to buy blindly
        if (grade === "A") notes.push(`Thuận H4 và ${tfU}: vùng đẹp nhất để chờ mẫu nến ${buy ? "tăng" : "giảm"}`);
        if (grade === "B") notes.push(`Thuận H4 nhưng ${tfU} đang ngược: chờ ${tfU} đảo chiều + mẫu nến`);
        if (grade === "C") notes.push("Ngược xu hướng H4: bỏ qua");
      } else {
        if (grade === "A") notes.push(`Thuận H4 và ${tfU}: loại lệnh chờ tốt nhất trong backtest`);
        if (grade === "B") notes.push(`Thuận H4 nhưng ${tfU} đang ngược: chờ ${tfU} đảo chiều rồi hãy đặt`);
        if (grade === "C") notes.push("Ngược xu hướng H4: không khuyến nghị (backtest lỗ ở mọi khung)");
      }
      if (slInsideZone) notes.push(`Vùng rộng hơn SL tối đa: SL $${slDist.toFixed(0)} nằm trong vùng, dễ bị quét`);
      if (blocker) notes.push(`TP1 vướng ${buy ? "kháng cự" : "hỗ trợ"} ${blocker.mid.toFixed(1)}: cân nhắc chốt sớm`);

      plans.push({
        signal: buy ? "BUY_LIMIT" : "SELL_LIMIT",
        side,
        entry,
        sl,
        tp1,
        tp2,
        slUsd: slDist,
        pips: Math.round(slDist * 10),
        zone,
        distance: Math.abs(livePrice - entry),
        withTrend,
        ltfAligned,
        grade,
        notes,
        expiresAt: nowMs + validMs,
        validHours: Math.round(validMs / HOUR_MS),
        invalidation: buy ? `Hủy nếu nến đóng dưới ${(zone.low - 0.3 * atr).toFixed(1)}` : `Hủy nếu nến đóng trên ${(zone.high + 0.3 * atr).toFixed(1)}`
      });
    }
    // Best grade first
    return plans.sort((a, b) => a.grade.localeCompare(b.grade) || a.distance - b.distance);
  }

  /**
   * A zone stops being offered once price is within 0.3 ATR of it, which is exactly when the
   * trader's pending order is about to fill. Keep the previous plan for that side on screen
   * until it expires, is invalidated, or price has left the area (more than 1.5 ATR away).
   */
  function carryLimitPlans(prevPlans, plans, { livePrice, atr, nowMs }) {
    const out = [...(plans || [])];
    for (const p of prevPlans || []) {
      if (out.some((q) => q.side === p.side)) continue;
      const buy = p.side === "BUY";
      const invalid = buy ? livePrice < p.zone.low - 0.3 * atr : livePrice > p.zone.high + 0.3 * atr;
      if (invalid || nowMs > p.expiresAt || Math.abs(livePrice - p.entry) > 1.5 * atr) continue;
      const note = "Giá đã tới vùng: giữ nguyên lệnh chờ đã đặt";
      out.push({ ...p, carried: true, distance: Math.abs(livePrice - p.entry), notes: p.notes.includes(note) ? p.notes : [note, ...p.notes] });
    }
    return out.sort((a, b) => a.grade.localeCompare(b.grade) || a.distance - b.distance);
  }

  // ==================== DETAILED ANALYSIS (text for the HUD / app) ====================
  function describeCandle(c, atr) {
    const range = c.high - c.low;
    if (range <= 0) return "Nến đứng giá";
    const body = Math.abs(c.close - c.open);
    const upper = c.high - Math.max(c.open, c.close);
    const lower = Math.min(c.open, c.close) - c.low;
    const dir = c.close >= c.open ? "tăng" : "giảm";
    const size = range >= 1.5 * atr ? "biên độ lớn" : range <= 0.5 * atr ? "biên độ nhỏ" : "biên độ vừa";
    if (lower >= 0.55 * range) return `Râu dưới dài (${size}): lực mua đỡ giá`;
    if (upper >= 0.55 * range) return `Râu trên dài (${size}): lực bán chặn giá`;
    if (body >= 0.7 * range) return `Nến ${dir} thân đặc (${size}): động lượng ${dir} rõ`;
    if (body <= 0.25 * range) return `Nến doji (${size}): lưỡng lự`;
    return `Nến ${dir} (${size})`;
  }

  function buildDetailedAnalysis(ctx) {
    const { tf, livePrice, h4Struct, ltfStruct, h4Ema21, h4Ema50, h4Rsi, ema21, ema50, rsi, atr, h4Atr, ltfClosed,
      killzone, newsInfo, sweep, asianRange, daily, levels, scoreParts, bullScore, bearScore, signal, minGap, threshold, pa } = ctx;
    const f = (x, d = 1) => Number(x).toFixed(d);
    const h4Bull = h4Struct.bias === "BULLISH";
    const ltfBull = ltfStruct.bias === "BULLISH";
    const sections = [];

    // 1. Trend & structure (price action: top-down from swing points + EMA20)
    const aligned = h4Bull === ltfBull;
    if (pa) {
      const tr = pa.trends;
      const tone = (t) => (t && t.dir === "UP" ? "bull" : t && t.dir === "DOWN" ? "bear" : "warn");
      const items = [
        { k: "H4 (xu hướng chính)", v: tr.h4.label.replace(/^H4 /, ""), tone: tone(tr.h4) },
        { k: "H1 (cấu trúc)", v: tr.h1 ? tr.h1.label.replace(/^H1 /, "") : "Chưa đủ nến H1", tone: tone(tr.h1) },
        { k: `${tf} (vào lệnh)`, v: tr.ltf.label.replace(new RegExp("^" + tf + " "), ""), tone: tone(tr.ltf) }
      ];
      const bias = pa.bias;
      items.push({
        k: "Kết luận top-down",
        v: bias
          ? `Ưu tiên ${bias === "BUY" ? "MUA" : "BÁN"}: chỉ vào khi có mẫu nến ${bias === "BUY" ? "tăng" : "giảm"} tại hỗ trợ/kháng cự hoặc EMA20`
          : "H4 và H1 chưa cùng chiều: đứng ngoài hoặc chỉ lướt rất nhanh trong biên",
        tone: bias === "BUY" ? "bull" : bias === "SELL" ? "bear" : "warn"
      });
      sections.push({ title: "Xu hướng đa khung (Price Action)", items });

      const pItems = pa.patterns.length
        ? pa.patterns.slice(0, 3).map((p) => ({
            k: `${p.ok ? "✅" : "✖"} ${p.side === "BUY" ? "MUA" : "BÁN"}`,
            v: `${p.name}${p.loc.hits.length ? ` tại ${p.loc.hits.map((h) => h.text).join(", ")}` : ""}${p.notes.length ? ` · ${p.notes.join("; ")}` : ""}`,
            tone: p.ok ? (p.side === "BUY" ? "bull" : "bear") : "warn"
          }))
        : [{ k: "Nến vừa đóng", v: `${describeCandle(ltfClosed.at(-1), atr)} · chưa thành mẫu PA`, tone: "" }];
      pItems.push({ k: "Quy tắc vào", v: `BUY STOP trên đỉnh / SELL STOP dưới đáy nến tín hiệu, hủy nếu 2 nến không khớp. SL sau mẫu nến $5-10, TP1 ${pa.risk.tp1R}R, TP2 ${pa.risk.tp2R}R (tối đa $20). Lọc theo H1, EMA20 và phiên.${tf === "M5" ? " ATR M5 từ $2 đến dưới $5." : ""}`, tone: "" });
      sections.push({ title: "Mẫu nến Price Action", items: pItems });
    } else sections.push({
      title: "Xu hướng & cấu trúc",
      items: [
        { k: "H4", v: `${h4Struct.label} · EMA21 ${f(h4Ema21)} ${h4Ema21 >= h4Ema50 ? ">" : "<"} EMA50 ${f(h4Ema50)}`, tone: h4Bull ? "bull" : "bear" },
        { k: tf, v: `${ltfStruct.label} · EMA21 ${f(ema21)} ${ema21 >= ema50 ? ">" : "<"} EMA50 ${f(ema50)}`, tone: ltfBull ? "bull" : "bear" },
        {
          k: "Đồng thuận",
          v: aligned
            ? `H4 và ${tf} cùng ${h4Bull ? "tăng" : "giảm"}: ưu tiên ${h4Bull ? "MUA" : "BÁN"} theo xu hướng`
            : `Lệch pha: H4 ${h4Bull ? "tăng" : "giảm"}, ${tf} ${ltfBull ? "tăng" : "giảm"} → chờ ${tf} quay lại cùng chiều H4`,
          tone: aligned ? (h4Bull ? "bull" : "bear") : "warn"
        }
      ]
    });

    // 2. Momentum
    const rsiTxt = rsi > 70 ? "quá mua, dễ điều chỉnh" : rsi >= 55 ? "phe mua chiếm ưu thế" : rsi > 45 ? "trung tính" : rsi >= 30 ? "phe bán chiếm ưu thế" : "quá bán, dễ hồi";
    const stretch = (livePrice - ema21) / atr;
    const lastBar = ltfClosed.at(-1);
    const last3 = ltfClosed.slice(-3);
    const up3 = last3.filter((c) => c.close > c.open).length;
    sections.push({
      title: "Động lượng",
      items: [
        { k: `RSI ${tf}`, v: `${f(rsi, 0)}: ${rsiTxt} · RSI H4 ${f(h4Rsi, 0)}`, tone: rsi >= 55 ? "bull" : rsi <= 45 ? "bear" : "" },
        {
          k: "Giá vs EMA21",
          v: `${stretch >= 0 ? "+" : ""}${f(stretch)} ATR${Math.abs(stretch) > 2 ? " · kéo giãn xa, dễ hồi về EMA" : Math.abs(stretch) < 0.3 ? " · đang sát EMA21" : ""}`,
          tone: Math.abs(stretch) > 2 ? "warn" : ""
        },
        { k: "Nến vừa đóng", v: describeCandle(lastBar, atr), tone: "" },
        { k: "3 nến gần nhất", v: `${up3} tăng / ${3 - up3} giảm`, tone: up3 >= 2 ? "bull" : "bear" }
      ]
    });

    // 3. Volatility & session
    const vol = [];
    if (pa && PA) {
      const tooWild = atr > PA.RISK.maxSl;
      vol.push({
        k: "ATR",
        v: `${tf} $${f(atr, 2)} · H4 $${f(h4Atr, 2)}${tooWild ? ` · biến động lớn hơn SL tối đa $${PA.RISK.maxSl}: ít kèo scalping đạt chuẩn, nên xem M1 hoặc đứng ngoài` : ` · SL scalping $${PA.RISK.minSl}-${PA.RISK.maxSl}`}`,
        tone: tooWild ? "warn" : ""
      });
    } else vol.push({ k: "ATR", v: `${tf} $${f(atr, 2)} · H4 $${f(h4Atr, 2)} (SL tối thiểu nên ≥ 0.8 ATR)`, tone: "" });
    if (daily && daily.adr) {
      const todayRange = daily.todayHigh - daily.todayLow;
      const pct = Math.round((todayRange / daily.adr) * 100);
      vol.push({
        k: "Biên độ hôm nay",
        v: `$${f(todayRange)} / trung bình ngày $${f(daily.adr)} (${pct}%)${pct >= 90 ? " · đã chạy gần hết biên độ, hạn chế đuổi giá" : pct <= 40 ? " · còn nhiều dư địa" : ""}`,
        tone: pct >= 90 ? "warn" : ""
      });
    }
    vol.push({ k: "Phiên", v: killzone.label + (killzone.isKillzone ? " · thanh khoản cao, tín hiệu đáng tin hơn" : ""), tone: killzone.isKillzone ? "hot" : "" });
    if (newsInfo && newsInfo.badge) vol.push({ k: "Tin tức", v: newsInfo.badge, tone: newsInfo.isDanger ? "bear" : newsInfo.unavailable ? "warn" : "" });
    sections.push({ title: "Biến động & phiên", items: vol });

    // 4. Liquidity
    const liq = [{ k: "Quét thanh khoản", v: sweep.label, tone: sweep.scoreSide === "BUY" ? "bull" : sweep.scoreSide === "SELL" ? "bear" : sweep.type === "INDUCEMENT" ? "warn" : "" }];
    if (asianRange) {
      const pos = livePrice > asianRange.high ? "giá đang TRÊN vùng Á (đã phá đỉnh)" : livePrice < asianRange.low ? "giá đang DƯỚI vùng Á (đã phá đáy)" : "giá đang TRONG vùng Á";
      liq.push({ k: "Vùng phiên Á", v: `${f(asianRange.low)} - ${f(asianRange.high)} · ${pos}`, tone: "" });
    }
    if (daily) {
      liq.push({ k: "Hôm qua (PDH/PDL)", v: `${f(daily.pdh)} / ${f(daily.pdl)} · cách ${f(daily.pdh - livePrice)} / ${f(livePrice - daily.pdl)} USD`, tone: "" });
    }
    sections.push({ title: "Thanh khoản", items: liq });

    // 5. Scenarios built from the support / resistance map
    const s1 = levels.supports[0];
    const s2 = levels.supports[1];
    const r1 = levels.resistances[0];
    const r2 = levels.resistances[1];
    const zt = (z) => (z ? `${f(z.low)}-${f(z.high)}` : "--");
    const scenarios = [];
    if (h4Bull) {
      scenarios.push({
        tone: "bull",
        title: "Kịch bản chính: MUA theo H4",
        text: s1
          ? `Giữ trên hỗ trợ ${zt(s1)} → mục tiêu ${r1 ? zt(r1) : "đỉnh gần nhất"}${r2 ? `, sau đó ${zt(r2)}` : ""}. Điểm đẹp: chờ giá hồi về ${zt(s1)} có nến từ chối giảm.`
          : `Không có hỗ trợ gần: tránh mua đuổi, chờ giá hồi về EMA21 ${f(ema21)}.`
      });
      scenarios.push({
        tone: "bear",
        title: "Kịch bản phụ: điều chỉnh",
        text: s1
          ? `Nến ${tf} đóng dưới ${f(s1.low)} → mất hỗ trợ, giá có thể về ${s2 ? zt(s2) : "vùng thấp hơn"}. Chưa bán ngược H4 cho tới khi H4 phá cấu trúc.`
          : `Nến ${tf} đóng dưới ${f(ltfStruct.swingLow)} → ${tf} gãy cấu trúc tăng, đứng ngoài.`
      });
    } else {
      scenarios.push({
        tone: "bear",
        title: "Kịch bản chính: BÁN theo H4",
        text: r1
          ? `Giá còn dưới kháng cự ${zt(r1)} → mục tiêu ${s1 ? zt(s1) : "đáy gần nhất"}${s2 ? `, sau đó ${zt(s2)}` : ""}. Điểm đẹp: chờ giá hồi lên ${zt(r1)} có nến từ chối tăng.`
          : `Không có kháng cự gần: tránh bán đuổi, chờ giá hồi lên EMA21 ${f(ema21)}.`
      });
      scenarios.push({
        tone: "bull",
        title: "Kịch bản phụ: hồi phục",
        text: r1
          ? `Nến ${tf} đóng trên ${f(r1.high)} → vượt kháng cự, giá có thể lên ${r2 ? zt(r2) : "vùng cao hơn"}. Chưa mua ngược H4 cho tới khi H4 phá cấu trúc.`
          : `Nến ${tf} đóng trên ${f(ltfStruct.swingHigh)} → ${tf} gãy cấu trúc giảm, đứng ngoài.`
      });
    }

    // 6. Verdict
    const gap = Math.abs(bullScore - bearScore);
    const lead = bullScore >= bearScore ? "MUA" : "BÁN";
    let verdict;
    if (pa) {
      const b = pa.best;
      if (signal === "NEWS_WAIT") verdict = "Đang khóa lệnh vì sát tin đỏ USD: đứng ngoài tới khi tin ra xong.";
      else if (b) verdict = `${b.side === "BUY" ? "MUA" : "BÁN"} theo Price Action: ${b.name} · ${b.entryType === "STOP" ? `đặt ${b.side} STOP ${f(b.entry, 2)}` : `vào ngay ${f(b.entry, 2)}`} · SL $${f(b.risk.slDist)} · TP ${f(b.risk.tp1, 2)} / ${f(b.risk.tp2, 2)}.`;
      else if (!pa.bias) verdict = "H4 và H1 chưa đồng thuận: đứng ngoài, chờ hai khung cùng chiều.";
      else verdict = `Xu hướng ${pa.bias === "BUY" ? "tăng" : "giảm"} rõ: chờ giá hồi về hỗ trợ/kháng cự hoặc EMA20 và có nến tín hiệu ${pa.bias === "BUY" ? "tăng" : "giảm"} đóng cửa.`;
    } else if (signal === "BUY" || signal === "SELL") verdict = `Đủ điều kiện vào lệnh ${signal === "BUY" ? "MUA" : "BÁN"} theo luật (điểm ${f(Math.max(bullScore, bearScore))}, chênh ${f(gap)}).`;
    else if (signal === "NEWS_WAIT") verdict = "Đang khóa lệnh vì sát tin đỏ USD: đứng ngoài tới khi tin ra xong.";
    else if (Math.max(bullScore, bearScore) < threshold) verdict = `Chưa đủ điểm (${f(Math.max(bullScore, bearScore))}/${threshold}): thị trường chưa rõ ràng, ưu tiên lệnh chờ tại vùng hỗ trợ/kháng cự.`;
    else if (gap < minGap) verdict = `Hai phe giằng co (chênh ${f(gap)} < ${minGap}): chờ một phe áp đảo hoặc đặt lệnh chờ tại vùng.`;
    else verdict = `Phe ${lead} mạnh hơn nhưng ngược xu hướng H4: không vào lệnh market, chỉ cân nhắc lệnh chờ thuận H4.`;

    return {
      sections,
      scenarios,
      verdict,
      score: {
        bull: Number(bullScore.toFixed(1)),
        bear: Number(bearScore.toFixed(1)),
        threshold,
        minGap,
        mode: pa ? "pa" : "smc",
        parts: scoreParts.map((p) => ({ ...p, pts: Number(p.pts.toFixed(1)) }))
      }
    };
  }

  function shortTrend(t) {
    if (!t) return "--";
    const w = t.dir === "UP" ? "TĂNG" : t.dir === "DOWN" ? "GIẢM" : "NGANG";
    if (!t.swing || t.swing === "--") return w;
    const bos = t.swing.match(/phá (đỉnh|đáy)/);
    return bos ? `${w} · ${bos[0]}` : `${w} · ${t.swing}`;
  }

  // Closed higher-timeframe bars built from closed lower-timeframe bars (UTC buckets);
  // the last bucket is dropped because it is still forming.
  function aggregateClosed(closed, bucketMs) {
    const out = [];
    for (const c of closed) {
      const t = Math.floor(c.time / bucketMs) * bucketMs;
      const l = out.at(-1);
      if (l && l.time === t) {
        l.high = Math.max(l.high, c.high);
        l.low = Math.min(l.low, c.low);
        l.close = c.close;
      } else out.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close });
    }
    return out.slice(0, -1);
  }

  // ==================== CORE MULTI-TIMEFRAME ANTI-REPAINT ENGINE ====================
  /**
   * ltfCandles / h4Candles: oldest → newest, the LAST candle is the live (unclosed) one.
   * nowMs: wall-clock time of the decision (killzone); the backtest passes simulated time.
   */
  function analyzeMarket({
    ltfCandles,
    h4Candles,
    h1Candles = null,
    livePrice: tvLivePrice = null,
    interval = "15m",
    slMultiplier = 1.5,
    useSmcFilter = true,
    useNewsFilter = true,
    newsInfo = { isDanger: false, badge: "", detail: null },
    nowMs = Date.now(),
    feedSource = "",
    h4Source = "",
    rules = "pa",
    limitOpts = {},
    paOpts = {}
  }) {
    if (!h4Candles || h4Candles.length === 0) h4Candles = ltfCandles;
    const livePrice = tvLivePrice && tvLivePrice > 1000 ? tvLivePrice : ltfCandles.at(-1).close;
    const ltfResolved = { feedSource };

    // ANTI-REPAINT: Split strictly into CLOSED candles vs Live Tick
    const ltfClosed = ltfCandles.slice(0, -1);
    const h4Closed = h4Candles.slice(0, -1);

    // 1. H4 Macro Context (Closed bars)
    const h4Closes = h4Closed.map((c) => c.close);
    const h4Ema21 = calcEMA(h4Closes, 21).at(-1);
    const h4Ema50 = calcEMA(h4Closes, 50).at(-1);
    const h4Rsi = calcRSI(h4Closes, 14);
    const h4Atr = calcATR(h4Closed, 14);
    const h4Struct = detectStructureClosed(h4Closed, h4Ema21, h4Ema50);
    const h4Smc = detectSMCClosed(h4Closed, livePrice, h4Atr);

    // 2. Execution Timeframe Context (Closed bars)
    const closedCloses = ltfClosed.map((c) => c.close);
    const ema21 = calcEMA(closedCloses, 21).at(-1);
    const ema50 = calcEMA(closedCloses, 50).at(-1);
    const rsi = calcRSI(closedCloses, 14);
    const atr = calcATR(ltfClosed, 14);
    const ltfStruct = detectStructureClosed(ltfClosed, ema21, ema50);
    const smc = detectSMCClosed(ltfClosed, livePrice, atr);

    // 3. Killzone, Asian Range & Liquidity Sweep
    const killzone = evaluateKillzone(nowMs);
    const asianRange = computeAsianRange(ltfClosed);
    const sweep = detectLiquiditySweep(ltfClosed, atr, asianRange, killzone);

    const recentClosed = ltfClosed.slice(-12);
    const swingHigh = Math.max(...recentClosed.map((c) => c.high));
    const swingLow = Math.min(...recentClosed.map((c) => c.low));

    // ==================== CONFLUENCE SCORING ====================
    let bullScore = 0;
    let bearScore = 0;
    const reasons = [];
    const scoreParts = []; // every point given, for the detailed analysis
    const give = (side, pts, label) => {
      if (side === "BUY") bullScore += pts;
      else bearScore += pts;
      scoreParts.push({ side, pts, label });
    };
    const TF = tfName(interval);

    if (h4Struct.bias === "BULLISH") {
      give("BUY", 2.0, `Xu hướng H4: ${h4Struct.label}`);
      reasons.push(`H4 ${h4Struct.label} (EMA21 > EMA50, RSI ${h4Rsi.toFixed(0)})`);
    } else {
      give("SELL", 2.0, `Xu hướng H4: ${h4Struct.label}`);
      reasons.push(`H4 ${h4Struct.label} (EMA21 < EMA50, RSI ${h4Rsi.toFixed(0)})`);
    }

    if (ema21 > ema50) give("BUY", 1.4, `EMA21 > EMA50 ${TF}`);
    else give("SELL", 1.4, `EMA21 < EMA50 ${TF}`);

    if (livePrice > ema21) give("BUY", 0.5, `Giá trên EMA21 ${TF}`);
    else give("SELL", 0.5, `Giá dưới EMA21 ${TF}`);

    if (rsi >= 46 && rsi <= 68) give("BUY", 1.2, `RSI ${TF} ${rsi.toFixed(0)}: vùng tăng khỏe`);
    else if (rsi <= 54 && rsi >= 32) give("SELL", 1.2, `RSI ${TF} ${rsi.toFixed(0)}: vùng giảm`);
    else if (rsi > 72) {
      give("SELL", 1.2, `RSI ${TF} ${rsi.toFixed(0)}: quá mua`);
      reasons.push(`RSI ${TF} quá mua (${rsi.toFixed(1)})`);
    } else if (rsi < 28) {
      give("BUY", 1.2, `RSI ${TF} ${rsi.toFixed(0)}: quá bán`);
      reasons.push(`RSI ${TF} quá bán (${rsi.toFixed(1)})`);
    }

    if (sweep.scoreSide === "BUY") {
      give("BUY", sweep.bonus, `Thanh khoản: ${sweep.label}`);
      reasons.push(`Thanh khoản: ${sweep.label} (${killzone.label})`);
    } else if (sweep.scoreSide === "SELL") {
      give("SELL", sweep.bonus, `Thanh khoản: ${sweep.label}`);
      reasons.push(`Thanh khoản: ${sweep.label} (${killzone.label})`);
    } else if (sweep.type === "INDUCEMENT") {
      reasons.push(`Cảnh báo: ${sweep.label}`);
    }

    if (killzone.isKillzone) {
      if (bullScore > bearScore) give("BUY", 0.4, `Đang trong ${killzone.label.replace(/^\S+\s/, "")}`);
      else give("SELL", 0.4, `Đang trong ${killzone.label.replace(/^\S+\s/, "")}`);
    }

    const bullPOI = smc.nearestBullOB || smc.nearestBullFVG;
    const bearPOI = smc.nearestBearOB || smc.nearestBearFVG;
    let poiStatus = "Chưa chạm vùng POI";
    let isTouchingPOI = false;

    if (useSmcFilter) {
      const inBullOB = smc.nearestBullOB?.inZone;
      const inBullFVG = smc.nearestBullFVG?.inZone;
      const inBearOB = smc.nearestBearOB?.inZone;
      const inBearFVG = smc.nearestBearFVG?.inZone;

      if (inBullOB || inBullFVG) {
        isTouchingPOI = true;
        const z = inBullOB ? smc.nearestBullOB : smc.nearestBullFVG;
        give("BUY", 2.1, `Giá đang test ${z.type} ${z.bottom.toFixed(1)}-${z.top.toFixed(1)}`);
        poiStatus = `⚡ Đang test ${z.type}`;
        reasons.push(`SMC (Closed): Giá chạm ${z.type} (${z.bottom.toFixed(1)}-${z.top.toFixed(1)})`);
      } else if (inBearOB || inBearFVG) {
        isTouchingPOI = true;
        const z = inBearOB ? smc.nearestBearOB : smc.nearestBearFVG;
        give("SELL", 2.1, `Giá đang test ${z.type} ${z.bottom.toFixed(1)}-${z.top.toFixed(1)}`);
        poiStatus = `⚡ Đang test ${z.type}`;
        reasons.push(`SMC (Closed): Giá chạm ${z.type} (${z.bottom.toFixed(1)}-${z.top.toFixed(1)})`);
      } else if (bullScore >= bearScore && bullPOI) {
        poiStatus = `Đón ${bullPOI.type} (${bullPOI.top.toFixed(1)})`;
      } else if (bearScore > bullScore && bearPOI) {
        poiStatus = `Đón ${bearPOI.type} (${bearPOI.bottom.toFixed(1)})`;
      }
    }

    let activeSide = bullScore >= bearScore ? "BUY" : "SELL";
    const threshold = useSmcFilter ? 4.8 : 4.0;
    let signal = "WAIT";

    // v3.2 rules, from walk-forward backtests (M15 1y + H1 2y, both halves of each):
    //  - trades against the H4 bias lost in every period → market trades must follow H4
    //  - a score gap < 2.5 between sides lost in every period → require a clear gap
    //  - limit orders at the POI lost in every period → shown as a zone to watch, not a trade
    // rules: "v31" restores the old behaviour (used by tools/backtest.mjs --rules v31).
    const legacy = rules === "v31";
    const paRules = rules === "pa";
    const minGap = legacy ? 1.3 : 2.5;
    const h4Bull = h4Struct.bias === "BULLISH";
    const bullLimitSetup =
      useSmcFilter && bullScore >= 3.6 && bullPOI && livePrice > bullPOI.top && livePrice - bullPOI.top <= 2.0 * atr;
    const bearLimitSetup =
      useSmcFilter && bearScore >= 3.6 && bearPOI && livePrice < bearPOI.bottom && bearPOI.bottom - livePrice <= 2.0 * atr;

    if (useNewsFilter && newsInfo.isDanger) {
      signal = "NEWS_WAIT";
      reasons.unshift(`⛔ Khóa lệnh Market: ${newsInfo.detail}`);
    } else if (bullScore >= threshold && bullScore - bearScore >= minGap && (legacy || h4Bull)) {
      signal = "BUY";
    } else if (bearScore >= threshold && bearScore - bullScore >= minGap && (legacy || !h4Bull)) {
      signal = "SELL";
    } else if (legacy && bullLimitSetup) {
      signal = "BUY_LIMIT";
    } else if (legacy && bearLimitSetup) {
      signal = "SELL_LIMIT";
    } else if (!legacy) {
      const strongSide = bullScore >= threshold ? "BUY" : bearScore >= threshold ? "SELL" : null;
      if (strongSide && (strongSide === "BUY") !== h4Bull) {
        reasons.push(`Bỏ qua ${strongSide}: ngược xu hướng H4 (backtest lỗ ở mọi giai đoạn)`);
      } else if (strongSide) {
        reasons.push(`Chưa vào: chênh lệch điểm ${Math.abs(bullScore - bearScore).toFixed(1)} < ${minGap} (tín hiệu chưa rõ)`);
      }
      if (bullLimitSetup && h4Bull) poiStatus = `👀 Theo dõi ${bullPOI.type} ${bullPOI.top.toFixed(1)}`;
      else if (bearLimitSetup && !h4Bull) poiStatus = `👀 Theo dõi ${bearPOI.type} ${bearPOI.bottom.toFixed(1)}`;
    }

    const maxScore = useSmcFilter ? 8.5 : 6.2;
    let confidence = Math.min(95, Math.max(46, Math.round((Math.max(bullScore, bearScore) / maxScore) * 100)));

    // ==================== ENTRY & STRICT BEHIND-POI STOP LOSS ====================
    let entry = livePrice;
    if (signal === "BUY_LIMIT" && bullPOI) entry = bullPOI.top;
    else if (signal === "SELL_LIMIT" && bearPOI) entry = bearPOI.bottom;

    let slDist;
    if (activeSide === "BUY") {
      let refLow = null;
      if (signal === "BUY_LIMIT" && bullPOI) {
        // Strictly below the POI bottom (and below nearby swingLow if swingLow sits just beneath POI)
        refLow = swingLow < bullPOI.bottom && bullPOI.bottom - swingLow <= 0.6 * atr ? swingLow : bullPOI.bottom;
      } else if (useSmcFilter && smc.nearestBullOB && smc.nearestBullOB.bottom < entry && smc.nearestBullOB.inZone) {
        refLow = smc.nearestBullOB.bottom;
      } else if (swingLow < entry) {
        refLow = swingLow;
      }

      if (refLow !== null && refLow < entry) {
        const rawDist = entry - (refLow - 0.25 * atr);
        if (rawDist >= 0.75 * atr && rawDist <= 2.8 * atr) {
          slDist = rawDist;
        } else if (rawDist > 0 && rawDist < 0.75 * atr) {
          slDist = Math.max(rawDist, 0.85 * atr);
        } else {
          slDist = slMultiplier * atr;
        }
        // Guarantee SL is always strictly below bullPOI.bottom on BUY_LIMIT
        if (signal === "BUY_LIMIT" && bullPOI) {
          slDist = Math.max(slDist, entry - (bullPOI.bottom - 0.2 * atr));
        }
      } else {
        slDist = slMultiplier * atr;
      }
    } else {
      let refHigh = null;
      if (signal === "SELL_LIMIT" && bearPOI) {
        refHigh = swingHigh > bearPOI.top && swingHigh - bearPOI.top <= 0.6 * atr ? swingHigh : bearPOI.top;
      } else if (useSmcFilter && smc.nearestBearOB && smc.nearestBearOB.top > entry && smc.nearestBearOB.inZone) {
        refHigh = smc.nearestBearOB.top;
      } else if (swingHigh > entry) {
        refHigh = swingHigh;
      }

      if (refHigh !== null && refHigh > entry) {
        const rawDist = refHigh + 0.25 * atr - entry;
        if (rawDist >= 0.75 * atr && rawDist <= 2.8 * atr) {
          slDist = rawDist;
        } else if (rawDist > 0 && rawDist < 0.75 * atr) {
          slDist = Math.max(rawDist, 0.85 * atr);
        } else {
          slDist = slMultiplier * atr;
        }
        if (signal === "SELL_LIMIT" && bearPOI) {
          slDist = Math.max(slDist, bearPOI.top + 0.2 * atr - entry);
        }
      } else {
        slDist = slMultiplier * atr;
      }
    }

    // Clamp relative to volatility: a fixed $30 cap was ~1 ATR on H4 at today's gold prices
    slDist = clampSlDist(slDist, atr);
    let sl = activeSide === "BUY" ? entry - slDist : entry + slDist;
    let tp1 = activeSide === "BUY" ? entry + slDist : entry - slDist;
    let tp2 = activeSide === "BUY" ? entry + slDist * 2 : entry - slDist * 2;

    reasons.push(`${tfName(interval)} ${ltfStruct.label} (Nến đóng) | ATR: $${atr.toFixed(2)}`);

    // ==================== SUPPORT / RESISTANCE, LIMIT PLANS, DETAILED ANALYSIS ====================
    const daily = computeDailyLevels(ltfClosed, h4Closed);
    const levels = computeKeyLevels({ ltfClosed, h4Closed, livePrice, atr, h4Atr, smc, h4Smc, asianRange, daily, interval });
    const limitPlans = buildLimitPlans({
      levels, livePrice, atr, h4Bull, ltfBull: ltfStruct.bias === "BULLISH", interval, nowMs,
      opts: rules === "pa" ? { scalp: PA.RISK, ...limitOpts } : limitOpts
    });

    // ==================== PRICE ACTION (default rules) ====================
    // Top-down H4 → H1 → entry TF, a bar pattern that closed at a location, stop entry beyond it,
    // stop loss $5-10 from structure, targets per timeframe. See pa.js.
    let pa = null;
    if (rules === "pa" && PA) {
      const tfMs = TF_MS[interval] || 900e3;
      let h1Closed = h1Candles && h1Candles.length > 1 ? h1Candles.slice(0, -1) : null;
      if (!h1Closed && tfMs < HOUR_MS) h1Closed = aggregateClosed(ltfClosed, HOUR_MS);
      if (interval === "1h") h1Closed = ltfClosed;
      const zones = [
        ...levels.supports.map((z) => ({ kind: "S", low: z.low, high: z.high })),
        ...levels.resistances.map((z) => ({ kind: "R", low: z.low, high: z.high })),
        ...(levels.inside ? [{ kind: "S", low: levels.inside.low, high: levels.inside.high }, { kind: "R", low: levels.inside.low, high: levels.inside.high }] : [])
      ];
      const formingOpen = ltfCandles.at(-1)?.open;
      const refPrice = Number.isFinite(formingOpen) && formingOpen > 0 ? formingOpen : livePrice;
      pa = PA.analyze({ ltfClosed, h1Closed, h4Closed, livePrice, refPrice, atr, zones, killzone, interval, opts: paOpts });
      if (paOpts.requireSmc) {
        const atClose = detectSMCClosed(ltfClosed, ltfClosed.at(-1).close, atr);
        for (const p of pa.patterns) {
          const zones = p.side === "BUY" ? [atClose.nearestBullOB,atClose.nearestBullFVG] : [atClose.nearestBearOB,atClose.nearestBearFVG];
          const zone = zones.find(z => z?.inZone);
          p.smcReason = sweep.scoreSide === p.side ? "Sweep" : zone ? zone.type : "";
          if (!p.smcReason) { p.ok=false; p.notes.unshift("Thiếu xác nhận SMC cùng chiều trên nến đóng"); }
          else p.notes.push("SMC cùng chiều · "+p.smcReason);
        }
        pa.best = pa.patterns.find(p => p.ok) || null;
      }
      const lastClosedBar = ltfClosed.at(-1);
      pa.expiresAt = lastClosedBar ? lastClosedBar.time + 3 * tfMs : nowMs + 2 * tfMs; // signal bar + 2 bars
      // A weekend or a stalled feed must not revive a signal from an older session.
      if (interval === "5m" && lastClosedBar && (nowMs >= lastClosedBar.time + 2 * tfMs ||
          ltfCandles.at(-1).time !== lastClosedBar.time + tfMs)) {
        for (const p of pa.patterns) {
          p.ok = false;
          p.notes.unshift("Nến M5 bị gián đoạn hoặc đã cũ, chờ nến mới");
        }
        pa.best = null;
      }
      const b = pa.best;
      if (b?.entryType === "STOP") {
        // Reopening a chart after a wick through the stop must not re-arm that order.
        const liveBar = ltfCandles.at(-1);
        b.triggered ||= b.side === "BUY" ? liveBar.high >= b.entry : liveBar.low <= b.entry;
      }
      reasons.length = 0;
      reasons.push(`Top-down: ${pa.trends.h4.label} · ${pa.trends.h1 ? pa.trends.h1.label : "H1 --"}`);
      if (useNewsFilter && newsInfo.isDanger) {
        signal = "NEWS_WAIT";
        reasons.unshift(`⛔ Khóa lệnh: ${newsInfo.detail}`);
      } else if (b) {
        signal = b.entryType === "STOP" ? `${b.side}_STOP` : b.side;
        reasons.unshift(`${b.name} tại ${b.loc.hits.map((h) => h.text).join(", ")}`);
        if (b.triggered) reasons.push(`Giá đã vượt ${b.entry.toFixed(2)}: lệnh STOP đã khớp, không đuổi theo nếu chưa vào`);
        else if (b.entryType === "STOP") reasons.push(`Đặt ${b.side} STOP ${b.entry.toFixed(2)}: chỉ khớp khi giá phá ${b.side === "BUY" ? "đỉnh" : "đáy"} nến tín hiệu, hủy sau 2 nến`);
        for (const n of b.notes) reasons.push(n);
      } else {
        signal = "WAIT";
        const top = pa.patterns[0];
        if (top) reasons.push(`${top.name}: bỏ qua (${top.notes.join("; ")})`);
        else reasons.push(`Chưa có mẫu nến Price Action trên nến ${tfName(interval)} vừa đóng`);
        if (atr > PA.RISK.maxSl) reasons.push(`ATR ${tfName(interval)} $${atr.toFixed(1)} > SL tối đa $${PA.RISK.maxSl}: thị trường quá biến động cho scalping, ít kèo đạt chuẩn`);
      }
      const s1 = levels.supports[0];
      const r1 = levels.resistances[0];
      poiStatus = `HT ${s1 ? s1.high.toFixed(1) : "--"} · KC ${r1 ? r1.low.toFixed(1) : "--"} · EMA20 ${pa.trends.ltf.ema20.toFixed(1)}`;
    }
    if (pa) {
      const b = pa.best;
      activeSide = b ? b.side : pa.bias || activeSide;
      if (b) {
        entry = b.entry;
        slDist = b.risk.slDist;
        sl = b.risk.sl;
        tp1 = b.risk.tp1;
        tp2 = b.risk.tp2;
        confidence = Math.min(95, 62 + 4 * b.score);
      } else {
        // reference plan for the bias side: market entry, stop from the recent swing, $5-10
        entry = livePrice;
        slDist = Math.min(PA.RISK.maxSl, Math.max(PA.RISK.minSl, slDist));
        const dir = activeSide === "BUY" ? 1 : -1;
        sl = entry - dir * slDist;
        tp1 = entry + dir * pa.risk.tp1R * slDist;
        tp2 = entry + dir * Math.min(PA.RISK.maxTp, PA.RISK.tp2R * slDist);
        confidence = Math.min(confidence, 60);
      }
      // Score meter + score table in price action terms
      scoreParts.length = 0;
      bullScore = 0;
      bearScore = 0;
      const tr = pa.trends;
      const trendPts = [["H4", tr.h4, 2], ["H1", tr.h1, 2], [tfName(interval), tr.ltf, 1]];
      for (const [name, t, w] of trendPts) {
        if (!t || t.dir === "RANGE") continue;
        give(t.dir === "UP" ? "BUY" : "SELL", w, `${name} ${t.dir === "UP" ? "tăng" : "giảm"} (${t.swing})`);
      }
      for (const side of ["BUY", "SELL"]) {
        const p = pa.patterns.find((x) => x.side === side);
        if (!p) continue;
        give(side, p.strength, p.name);
        if (p.loc.weight) give(side, Math.min(3, p.loc.weight), `Vị trí: ${p.loc.hits.map((h) => h.text).join(", ")}`);
      }
      if (killzone.isKillzone && pa.best) give(pa.best.side, 1, `Phiên ${killzone.label.replace(/^\S+\s/, "")}`);
    }

    const analysis = buildDetailedAnalysis({
      tf: tfName(interval), livePrice, h4Struct, ltfStruct, h4Ema21, h4Ema50, h4Rsi, ema21, ema50, rsi, atr, h4Atr,
      ltfClosed, killzone, newsInfo, sweep, asianRange, daily, levels, scoreParts, bullScore, bearScore, signal, minGap, threshold, pa
    });

    return {
      frame: { tf: interval, prices: ltfClosed.slice(-36).map((c) => c.close), openTime: ltfCandles.at(-1)?.time, closedTime: ltfClosed.at(-1)?.time, close: ltfClosed.at(-1)?.close,
        h1Time: h1Candles?.at(-1)?.time, h4Time: h4Candles.at(-1)?.time },
      source: paRules ? (paOpts.requireSmc ? "PA_SMC_V3.9.8" : "PA_V3.9.3") : "SMC_V3.3",
      scores: { bull: bullScore, bear: bearScore },
      feedSource: ltfResolved.feedSource,
      signal,
      activeSide,
      confidence,
      livePrice,
      usedVisionImage: false,
      killzone,
      news: newsInfo,
      sweep,
      asianRange,
      mtf: {
        h4Bias: h4Struct.bias,
        h4Label: h4Struct.label,
        h4Source,
        h4Rsi,
        ltfInterval: tfName(interval),
        ltfBias: ltfStruct.bias,
        ltfLabel: ltfStruct.label,
        ltfRsi: rsi,
        ltfAtr: atr,
        h1Label: pa?.trends.h1 ? pa.trends.h1.label : null,
        h4Short: pa ? shortTrend(pa.trends.h4) : null,
        h1Short: pa ? shortTrend(pa.trends.h1) : null,
        ltfShort: pa ? shortTrend(pa.trends.ltf) : null,
        h1Dir: pa?.trends.h1 ? pa.trends.h1.dir : null,
        h4Dir: pa ? pa.trends.h4.dir : null,
        ltfDir: pa ? pa.trends.ltf.dir : null,
        paH4Label: pa ? pa.trends.h4.label : null,
        paLtfLabel: pa ? pa.trends.ltf.label : null
      },
      smc: {
        ...smc,
        h4BullOB: h4Smc.nearestBullOB,
        h4BearOB: h4Smc.nearestBearOB,
        poiStatus,
        isTouchingPOI
      },
      setup: {
        entry,
        sl,
        tp1,
        tp2,
        slUsd: slDist,
        pips: Math.round(slDist * 10),
        entryType: pa?.best?.entryType || "MARKET",
        triggered: Boolean(pa?.best?.triggered),
        expiresAt: pa?.best?.entryType === "STOP" ? pa.expiresAt : null,
        smcReason: pa?.best?.smcReason || null,
        pattern: pa?.best ? { code: pa.best.code, name: pa.best.name, hi: pa.best.hi, lo: pa.best.lo } : null
      },
      pa: pa
        ? {
            bias: pa.bias,
            patterns: pa.patterns.map((p) => ({ side: p.side, code: p.code, name: p.name, strength: p.strength, ok: p.ok, notes: p.notes, where: p.loc.hits.map((h) => h.text), entry: p.entry, entryType: p.entryType }))
          }
        : null,
      reasons: reasons.slice(0, 5),
      levels,
      limitPlans,
      daily,
      analysis,
      rawContextForAI: {
        livePrice: Number(livePrice.toFixed(2)),
        feedSource: ltfResolved.feedSource,
        sessionKillzone: killzone.label,
        usdRedNews: newsInfo.badge,
        isNewsDanger: newsInfo.isDanger,
        asianRange: asianRange ? { high: Number(asianRange.high.toFixed(2)), low: Number(asianRange.low.toFixed(2)) } : null,
        liquiditySweep: sweep.label,
        previousDay: daily ? { high: Number(daily.pdh.toFixed(2)), low: Number(daily.pdl.toFixed(2)) } : null,
        supportZones: levels.supports.slice(0, 3).map((z) => [Number(z.low.toFixed(2)), Number(z.high.toFixed(2))]),
        resistanceZones: levels.resistances.slice(0, 3).map((z) => [Number(z.low.toFixed(2)), Number(z.high.toFixed(2))]),
        priceAction: pa
          ? {
              h4Trend: pa.trends.h4.label,
              h1Trend: pa.trends.h1 ? pa.trends.h1.label : null,
              entryTfTrend: pa.trends.ltf.label,
              ema20: Number(pa.trends.ltf.ema20.toFixed(2)),
              lastBarPatterns: pa.patterns.map((p) => `${p.name}${p.loc.hits.length ? " tại " + p.loc.hits.map((h) => h.text).join(", ") : ""}${p.ok ? " (đạt chuẩn)" : " (" + p.notes.join("; ") + ")"}`),
              rules: { ...pa.risk }
            }
          : null,
        h4Closed: {
          structure: h4Struct.label,
          ema21: Number(h4Ema21.toFixed(2)),
          ema50: Number(h4Ema50.toFixed(2)),
          rsi14: Number(h4Rsi.toFixed(1)),
          atr14: Number(h4Atr.toFixed(2)),
          bullOB: h4Smc.nearestBullOB ? [Number(h4Smc.nearestBullOB.bottom.toFixed(2)), Number(h4Smc.nearestBullOB.top.toFixed(2))] : null,
          bearOB: h4Smc.nearestBearOB ? [Number(h4Smc.nearestBearOB.bottom.toFixed(2)), Number(h4Smc.nearestBearOB.top.toFixed(2))] : null,
          last8ClosedCandles: h4Closed.slice(-8).map((c) => ({
            o: Number(c.open.toFixed(2)),
            h: Number(c.high.toFixed(2)),
            l: Number(c.low.toFixed(2)),
            c: Number(c.close.toFixed(2))
          }))
        },
        ltfClosed: {
          timeframe: tfName(interval),
          structure: ltfStruct.label,
          ema21: Number(ema21.toFixed(2)),
          ema50: Number(ema50.toFixed(2)),
          rsi14: Number(rsi.toFixed(1)),
          atr14: Number(atr.toFixed(2)),
          swingHigh: Number(swingHigh.toFixed(2)),
          swingLow: Number(swingLow.toFixed(2)),
          bullOB: smc.nearestBullOB ? [Number(smc.nearestBullOB.bottom.toFixed(2)), Number(smc.nearestBullOB.top.toFixed(2))] : null,
          bearOB: smc.nearestBearOB ? [Number(smc.nearestBearOB.bottom.toFixed(2)), Number(smc.nearestBearOB.top.toFixed(2))] : null,
          bullFVG: smc.nearestBullFVG ? [Number(smc.nearestBullFVG.bottom.toFixed(2)), Number(smc.nearestBullFVG.top.toFixed(2))] : null,
          bearFVG: smc.nearestBearFVG ? [Number(smc.nearestBearFVG.bottom.toFixed(2)), Number(smc.nearestBearFVG.top.toFixed(2))] : null,
          last12ClosedCandles: ltfClosed.slice(-12).map((c) => ({
            o: Number(c.open.toFixed(2)),
            h: Number(c.high.toFixed(2)),
            l: Number(c.low.toFixed(2)),
            c: Number(c.close.toFixed(2))
          }))
        }
      }
    };
  }

  const api = {
    calcEMA,
    calcRSI,
    calcATR,
    clampSlDist,
    evaluateKillzone,
    computeAsianRange,
    detectStructureClosed,
    detectLiquiditySweep,
    detectSMCClosed,
    findPivots,
    computeDailyLevels,
    computeKeyLevels,
    buildLimitPlans,
    carryLimitPlans,
    analyzeMarket
  };
  root.XauEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
