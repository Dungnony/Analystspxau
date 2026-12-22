/*
 * Shared helpers used by the content script, the background engine and the
 * Node backtester:
 *   - New York session clock (DST-aware) for killzones / Asian range
 *   - Gold (XAUUSD) market hours
 *   - The trade lifecycle used by the live journal AND the backtest, so both
 *     score trades with exactly the same rules.
 */
(function (root) {
  const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const nyFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit"
  });

  // { weekday 0-6, minutes since NY midnight } for a UTC timestamp
  function nyClock(ms) {
    const parts = {};
    for (const p of nyFormatter.formatToParts(new Date(ms))) parts[p.type] = p.value;
    const hour = Number(parts.hour) % 24;
    return { weekday: WEEKDAY[parts.weekday], minutes: hour * 60 + Number(parts.minute) };
  }

  const normalizeTf = (value) => String(value).toLowerCase().replace(/^([mh])(\d+)$/, "$2$1");

  // A closed or cancelled signal still blocks re-entry at a similar price for 30 minutes.
  function duplicateSignal(journal, tf, side, entry, now = Date.now()) {
    return journal.some((t) => normalizeTf(t.tf) === normalizeTf(tf) && t.side === side && Math.abs(t.entry - entry) < 2.2 &&
      (!isFinal(t) || now - t.createdAt < 30 * 60000));
  }

  // Don't reissue a STOP that already crossed its entry before this client saw it.
  function costBlocked(setup, cost) {
    const risk = Math.abs(setup.entry - setup.sl);
    return Number.isFinite(cost) && cost > 0 && risk > 0 && cost >= 0.10 * risk;
  }
  function watchOnly(plan, tf) {
    return normalizeTf(tf) === "5m" && plan?.side === "SELL";
  }
  function signalGate(journal, result, tf, options) {
    const gate = riskGate(journal, options);
    const tracking = journal.find((t) => OPEN_STATUSES.includes(t.status) && normalizeTf(t.tf) === normalizeTf(tf) &&
      t.signal === result.signal && t.side === result.activeSide &&
      ["entry", "sl", "tp1", "tp2"].every((k) => Number.isFinite(t[k]) &&
        Number.isFinite(result.setup[k]) && t[k].toFixed(2) === result.setup[k].toFixed(2)));
    if (tracking) {
      const status = { PENDING: "Chờ khớp", ACTIVE: "Đã khớp", RUN_TP2: "Đã chốt TP1" }[tracking.status];
      return { ...gate, blocked: true, code: "TRACKING", tradeStatus: tracking.status, status, reason: status + " · đang theo dõi trong Thống kê." };
    }
    if (gate.blocked) return gate;
    if (costBlocked(result.setup, options.cost)) return { ...gate, blocked: true, code: "COST", reason: "Chi phí khứ hồi ước tính đạt 0,10R trở lên." };
    if (result.setup.triggered || (result.setup.expiresAt && result.setup.expiresAt <= (options.now ?? Date.now()))) {
      return { ...gate, blocked: true, code: "MISSED", reason: "Lệnh đã qua điểm kích hoạt hoặc hết hạn, chờ mẫu nến mới." };
    }
    if (duplicateSignal(journal, tf, result.activeSide, result.setup.entry, options.now)) {
      return { ...gate, blocked: true, code: "DUPLICATE", reason: "Đã ghi lệnh cùng chiều gần mức giá này. Chờ lệnh đóng và đủ 30 phút từ lúc ghi." };
    }
    return gate;
  }

  // Both clients journal prices to cents. A matching plan on another TF is the same position.
  function hasOpenLimitPlan(journal, plan, tf) {
    return journal.some((t) => {
      if (isFinal(t) || t.side !== plan.side || t.signal !== plan.signal) return false;
      if (normalizeTf(t.tf) === normalizeTf(tf) && Math.abs(t.entry - plan.entry) < 1) return true;
      return ["entry", "sl", "tp1", "tp2"].every((k) =>
        Number.isFinite(t[k]) && Number.isFinite(plan[k]) && t[k].toFixed(2) === plan[k].toFixed(2));
    });
  }

  // UTC timestamp of the New York midnight that starts the NY day containing `ms`
  function nyDayStartUtc(ms) {
    return ms - nyClock(ms).minutes * 60000 - (ms % 60000);
  }

  // Spot gold trades Sun 18:00 → Fri 17:00 New York, with a daily break 17:00-18:00
  function isGoldMarketOpen(ms = Date.now()) {
    const { weekday, minutes } = nyClock(ms);
    if (weekday === 6) return false;
    if (weekday === 5 && minutes >= 17 * 60) return false;
    if (weekday === 0 && minutes < 18 * 60) return false;
    if (minutes >= 17 * 60 && minutes < 18 * 60) return false;
    return true;
  }

  // ==================== TRADE LIFECYCLE ====================
  // Status: PENDING → ACTIVE → RUN_TP2 (50% closed at TP1, SL to BE).
  // R is based on each trade's saved levels, including older versions.
  const FINAL_STATUSES = ["TP2", "TP1_BE", "SL", "CANCELLED"];
  const PENDING_EXPIRY_MS = 8 * 3600 * 1000;

  function isFinal(t) {
    return FINAL_STATUSES.includes(t.status);
  }

  /**
   * Advance one trade with a price range observed over a period.
   * `bar` = { hi, lo, now, open?, close? }. For a single tick hi === lo.
   * Inside one range the order of high/low is unknown, so the adverse outcome
   * is assumed first (conservative), and a limit order cannot also take profit
   * in the same range it was filled in.
   * Returns the event name ("FILL" | "SL" | "TP1" | "TP2" | "BE" | "CANCEL") or null.
   */
  function stepTrade(t, bar) {
    if (bar.now < t.createdAt) return null;
    const ev = stepTradeInner(t, bar);
    // remember when a trade closed (daily loss limit, statistics)
    if (ev && isFinal(t) && !t.closedAt) t.closedAt = bar.now;
    return ev;
  }

  // Distance of a target from the entry in R (fallback when the levels are missing)
  function legR(t, level, fallback) {
    const risk = Math.abs(t.entry - t.sl);
    const k = risk > 0 && Number.isFinite(level) ? Math.abs(level - t.entry) / risk : NaN;
    return Number.isFinite(k) && k > 0 ? k : fallback;
  }
  // Journal R of the 2-order plan (both orders same size): TP1 then entry = r1/2, both TPs = (r1+r2)/2
  // Store unrounded leg returns. Rounding 0.375 to 0.38 per trade biases the total.
  const runR = (t) => legR(t, t.tp1, 1) / 2;
  const fullR = (t) => (legR(t, t.tp1, 1) + legR(t, t.tp2, 2)) / 2;

  function stepTradeInner(t, bar) {
    if (isFinal(t)) return null;
    const { hi, lo, now } = bar; // bar.open (optional) lets a STOP order fill at a gap
    const buy = t.side === "BUY";
    const slRisk = Math.max(1.0, Math.abs(t.entry - t.sl));
    const adverse = buy ? lo : hi; // worst price for the position in this range
    const favorable = buy ? hi : lo; // best price for the position in this range
    const reached = (price, level) => (buy ? price >= level : price <= level);
    const fell = (price, level) => (buy ? price <= level : price >= level);

    if (t.status === "PENDING") {
      // Limit plans carry their own validity (expiresAt); older trades use the default 8 h
      if (now > (t.expiresAt || t.createdAt + PENDING_EXPIRY_MS)) {
        t.status = "CANCELLED";
        return "CANCEL";
      }
      // BUY STOP / SELL STOP (price action entry beyond the signal bar): fills when price
      // moves THROUGH the entry in the trade direction.
      if (t.entryType === "STOP") {
        const slHit = fell(adverse, t.sl);
        if (!reached(favorable, t.entry)) {
          if (slHit) {
            // the pattern failed before triggering
            t.status = "CANCELLED";
            return "CANCEL";
          }
          return null;
        }
        // A gap through the stop fills at the bar's open (worse price, same SL)
        if (typeof bar.open === "number" && reached(bar.open, t.entry) && bar.open !== t.entry) {
          const r = Math.abs(bar.open - t.sl);
          const d = buy ? 1 : -1;
          // Keep the original trade's R multiples.
          const k1 = legR(t, t.tp1, 1);
          const k2 = legR(t, t.tp2, 2);
          t.entry = bar.open;
          t.tp1 = bar.open + d * k1 * r;
          t.tp2 = bar.open + d * Math.min(t.maxTp || Infinity, k2 * r);
          t.slUsd = r;
        }
        t.filledAt = now;
        // order inside one range unknown: SL in the fill range counts, no TP in the fill range
        if (slHit) {
          t.status = "SL";
          t.rMultiple = -1.0;
          return "SL";
        }
        t.status = "ACTIVE";
        return "FILL";
      }
      if (fell(adverse, t.entry)) {
        if (fell(adverse, t.sl)) {
          t.status = "SL";
          t.rMultiple = -1.0;
          return "SL";
        }
        t.status = "ACTIVE";
        t.filledAt = now;
        return "FILL";
      }
      // Track if price pulled at least 55% of the way toward entry
      const initGap = Math.max(0.5, Math.abs((t.createdPrice || t.entry) - t.entry));
      if (Math.abs(adverse - t.entry) <= 0.45 * initGap) t.approachedEntry = true;
      // Cancel if price ran > 3.5R away, or approached entry then reached TP2 without filling
      const runAway = Math.abs(favorable - t.entry);
      if (runAway > 3.5 * slRisk || (t.approachedEntry && reached(favorable, t.tp2))) {
        t.status = "CANCELLED";
        return "CANCEL";
      }
      return null;
    }

    if (t.status === "ACTIVE") {
      if (fell(adverse, t.sl)) {
        t.status = "SL";
        t.rMultiple = -1.0;
        return "SL";
      }
      if (reached(favorable, t.tp2)) {
        t.hitTp1 = true;
        t.status = "TP2";
        t.rMultiple = fullR(t);
        return "TP2";
      }
      if (reached(favorable, t.tp1)) {
        t.hitTp1 = true;
        // The last price comes after the TP1 touch. An adverse extreme alone
        // cannot establish whether the new break-even stop was already active.
        const closedAtStop = Number.isFinite(bar.close) && bar.close >= lo && bar.close <= hi && fell(bar.close, t.entry);
        t.status = closedAtStop ? "TP1_BE" : "RUN_TP2";
        t.rMultiple = runR(t);
        return closedAtStop ? "BE" : "TP1";
      }
      return null;
    }

    if (t.status === "RUN_TP2") {
      if (fell(adverse, t.entry)) {
        t.status = "TP1_BE";
        t.rMultiple = runR(t);
        return "BE";
      }
      if (reached(favorable, t.tp2)) {
        t.status = "TP2";
        t.rMultiple = fullR(t);
        return "TP2";
      }
    }
    return null;
  }

  // ==================== RISK GATE (scalping discipline) ====================
  // Trading day = 17:00 → 17:00 New York (gold's daily close), ~4-5h sáng giờ Việt Nam.
  function tradingDayKey(ms) {
    return nyDayStartUtc(ms + 7 * 3600e3);
  }

  // H4 bars as TradingView / OANDA draw them: 4-hour blocks counted from 17:00 New York.
  // (Binance H4 bars start at 00:00 UTC, so they never line up with the chart.)
  function h4StartNy(ms) {
    const start = tradingDayKey(ms) - 7 * 3600e3;
    return start + Math.floor((ms - start) / 14400e3) * 14400e3;
  }
  function aggregateH4Ny(h1) {
    const out = [];
    for (const c of h1) {
      const time = h4StartNy(c.time);
      const b = out[out.length - 1];
      if (b && b.time === time) {
        b.high = Math.max(b.high, c.high);
        b.low = Math.min(b.low, c.low);
        b.close = c.close;
        b.volume += c.volume || 0;
      } else out.push({ time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 });
    }
    return out;
  }

  // ==================== SPOT QUOTES (calibration of the phone app) ====================
  // Every quote must carry its own time: a source that silently froze once shifted the app by $15.
  // Swissquote public XAU/USD feed → mid price, or null when malformed / older than maxAgeMs.
  function swissquoteQuote(json, now = Date.now(), maxAgeMs = 20000) {
    let best = null;
    for (const s of Array.isArray(json) ? json : []) {
      if (!(Math.abs(now - s.ts) <= maxAgeMs)) continue;
      for (const p of s.spreadProfilePrices || []) {
        if (!(p.bid > 1000 && p.ask >= p.bid)) continue;
        if (!best || p.ask - p.bid < best.spread) best = { price: (+p.bid + +p.ask) / 2, bid: +p.bid, ask: +p.ask, at: Number(s.ts), spread: p.ask - p.bid };
      }
    }
    return best && best.spread < 5 ? best : null;
  }
  function parseSwissquote(json, now, maxAgeMs) {
    return swissquoteQuote(json, now, maxAgeMs)?.price ?? null;
  }
  function parseGoldApi(json, now = Date.now(), maxAgeMs = 120000) {
    const p = Number(json?.price);
    return p > 1000 && Math.abs(now - Date.parse(json.updatedAt)) <= maxAgeMs ? p : null;
  }

  const OPEN_STATUSES = ["PENDING", "ACTIVE", "RUN_TP2"];

  /**
   * Whether a NEW trade may be opened now.
   *  maxLossPerDay: stop for the day after this many stop-losses (0 = off).
   *    Backtest M5 2 years (1 trade at a time): off → max drawdown 63R; 2 → 30R, same R per trade.
   *  oneAtATime: no new trade while another one is pending / running.
   */
  function riskGate(journal, { now = Date.now(), maxLossPerDay = 0, oneAtATime = false } = {}) {
    const day = tradingDayKey(now);
    const losses = (journal || []).filter((t) => t.status === "SL" && tradingDayKey(t.closedAt || t.createdAt) === day).length;
    if (maxLossPerDay > 0 && losses >= maxLossPerDay) {
      return {
        blocked: true,
        code: "DAY_STOP",
        losses,
        reason: `Đã thua ${losses} lệnh hôm nay (giới hạn ${maxLossPerDay}): nghỉ tới phiên mới (~4-5h sáng VN)`
      };
    }
    if (oneAtATime) {
      const open = (journal || []).find((t) => OPEN_STATUSES.includes(t.status));
      if (open) {
        return {
          blocked: true,
          code: "HAS_OPEN",
          losses,
          reason: `Đang có lệnh ${String(open.signal).replace("_", " ")} ${open.tf} chưa đóng: không mở thêm (1 kèo một lúc)`
        };
      }
    }
    return { blocked: false, code: null, losses, reason: "" };
  }

  // Statistics over closed trades only (open RUN_TP2 trades are not counted as wins yet)
  function journalStats(trades) {
    const closed = trades.filter((t) => ["TP2", "TP1_BE", "SL"].includes(t.status));
    const wins1 = closed.filter((t) => t.status !== "SL").length;
    const wins2 = closed.filter((t) => t.status === "TP2").length;
    const netR = closed.reduce((acc, t) => acc + (t.rMultiple || 0), 0);
    const open = trades.filter((t) => ["PENDING", "ACTIVE", "RUN_TP2"].includes(t.status)).length;
    return {
      total: trades.length,
      closed: closed.length,
      open,
      winRate1: closed.length ? wins1 / closed.length : 0,
      winRate2: closed.length ? wins2 / closed.length : 0,
      netR
    };
  }

  function m5Summary(journal) {
    const trades = journal.filter((t) => t.autoStrategy === "PA_V3.9.3" && normalizeTf(t.tf) === "5m");
    const st = journalStats(trades);
    const label = "PA M5 v3.9.3 · tự ghi";
    if (!st.closed) return label + " · chưa có lệnh đóng";
    const wins = trades.filter((t) => t.status === "TP1_BE" || t.status === "TP2").length;
    const unverified = trades.filter((t) => t.gapUnverified && isFinal(t) && t.status !== "CANCELLED").length;
    const fees = trades.filter(t => isFinal(t) && t.status !== "CANCELLED").reduce((sum,t) =>
      sum + (t.costUsd || 0) / (Math.abs(t.entry - t.sl) || 1), 0);
    return `${label} · TP1 ${wins}/${st.closed} (${(100 * st.winRate1).toFixed(1)}%) · TP2 ${(100 * st.winRate2).toFixed(1)}% · ${st.netR.toFixed(2)}R trước phí · ${(st.netR - fees).toFixed(2)}R sau phí ước tính` +
      (unverified ? ` · ${unverified} lệnh thiếu dữ liệu` : "");
  }

  // ==================== 2-ORDER PLAN ====================
  // Every setup is placed as 2 orders of equal size with the same entry and SL:
  // order 1 takes profit at TP1, order 2 at TP2 (2R, max $20);
  // when order 1 closes, order 2's SL moves to entry.
  function splitLots(capital, riskPct, slUsd) {
    const riskMoney = (capital * riskPct) / 100;
    const raw = slUsd > 0 ? riskMoney / (slUsd * 100) : 0; // 1 lot = 100 oz → $100 per $1
    const each = Math.max(0.01, Math.floor((raw / 2) * 100) / 100);
    const realRisk = each * 2 * slUsd * 100;
    return { riskMoney, each, total: Number((each * 2).toFixed(2)), realRisk, overRisk: realRisk > riskMoney * 1.05 + 0.005 };
  }

  const f2 = (x) => Number(x).toFixed(2);

  // "1:0.9" style reward of a target for the risk entry → sl
  function rrText(entry, sl, tp) {
    const risk = Math.abs(entry - sl);
    if (!(risk > 0) || !Number.isFinite(tp)) return "--";
    const k = Math.round((Math.abs(tp - entry) / risk) * 100) / 100;
    return `1:${k}`;
  }

  function orderText({ side, kind = "MARKET", tf, entry, sl, tp1, tp2, pips, lots, head = "", extra = [] }) {
    const buy = side === "BUY";
    const lot = lots ? `${lots.each.toFixed(2)} lot · ` : "";
    return [
      `${buy ? "🟢" : "🔴"} XAUUSD ${side} ${kind} · ${tf}${head ? ` · ${head}` : ""}`,
      `Entry ${f2(entry)} · SL ${f2(sl)} (-${pips} pips)`,
      `① Lệnh 1 · R:R ${rrText(entry, sl, tp1)} · ${lot}TP ${f2(tp1)}`,
      `② Lệnh 2 · R:R ${rrText(entry, sl, tp2)} · ${lot}TP ${f2(tp2)}`,
      "Lệnh 1 chốt → dời SL lệnh 2 về Entry",
      ...(lots?.overRisk ? [`⚠️ Lot tối thiểu: rủi ro thực tế $${lots.realRisk.toFixed(2)}`] : []),
      ...extra
    ].join("\n");
  }

  const EVENT_TEXT = {
    FILL: "✅ Đã khớp lệnh chờ",
    TP1: "💰 Lệnh 1 chạm TP1 → dời SL lệnh 2 về Entry",
    TP2: "🏆 Lệnh 2 chạm TP2",
    BE: "➖ Lệnh 2 về Entry (hòa): chỉ ăn lệnh 1",
    SL: "❌ Chạm Stop Loss (-1R)",
    CANCEL: "⌛ Lệnh chờ hết hạn / hủy"
  };

  function eventText(t, ev) {
    const label = EVENT_TEXT[ev] || ev;
    return `${label}\nXAUUSD ${t.signal.replace("_", " ")} · ${t.tf} · Entry ${t.entry} · SL ${t.sl} · TP ${t.tp1}/${t.tp2}`;
  }

  const api = { swissquoteQuote, costBlocked, watchOnly, nyClock, nyDayStartUtc, isGoldMarketOpen, stepTrade, tradingDayKey, h4StartNy, aggregateH4Ny, parseSwissquote, parseGoldApi, riskGate, signalGate, OPEN_STATUSES, isFinal, duplicateSignal, hasOpenLimitPlan, journalStats, m5Summary, FINAL_STATUSES, splitLots, orderText, rrText, eventText, EVENT_TEXT };
  root.XauShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
