// A single quote and one snapshot per timeframe. Secondary frames never log or alert.
(function (root) {
  "use strict";
  const Shared = root.XauShared;
  const Engine = root.XauEngine;
  const periods = { "1m": 60000, "5m": 300000, "15m": 900000, "30m": 1800000, "1h": 3600000, "4h": 14400000 };
  const label = (tf) => tf.slice(-1).toUpperCase() + tf.slice(0, -1);
  const validBar = (c) => Number.isFinite(c?.time) && c.low > 0 && c.low <= Math.min(c.open, c.close) &&
    c.high >= Math.max(c.open, c.close) && Number.isFinite(c.high);
  const current = (bars, tf, now) => bars?.length >= 45 && validBar(bars.at(-1)) &&
    bars.at(-1).time <= now && now < bars.at(-1).time + periods[tf];
  const isTouched = (p, hi, lo) => p.side === "BUY" ? lo <= p.entry : hi >= p.entry;
  function usable(p, price, now = Date.now()) {
    return !!p && Number.isFinite(price) && price > 0 && !p.touched && p.expiresAt > now &&
      (p.side === "SELL" ? p.sl > p.entry && p.entry > price && p.entry > p.tp1 && p.tp1 > p.tp2 :
       p.side === "BUY" && p.sl < p.entry && p.entry < price && p.entry < p.tp1 && p.tp1 < p.tp2);
  }

  function createBook() {
    const rows = new Map();
    function tick(hi, lo) {
      for (const row of rows.values()) {
        for (const p of row.plans) if (isTouched(p, hi, lo)) p.touched = true;
        if (row.stop && (row.side === "BUY" ? hi >= row.stop : lo <= row.stop)) row.triggered = true;
      }
    }
    function put(tf, result, price, source, now = Date.now()) {
      const prior = rows.get(tf);
      const bar = result.frame?.openTime;
      if (!Number.isFinite(bar) || !periods[tf] || !(price > 0)) return;
      if (prior?.source === source && prior.bar > bar) return;
      const prev = prior?.source === source ? prior : null;
      const same = prev?.bar === bar;
      const plans = [];
      for (const side of ["SELL", "BUY"]) {
        const old = prev?.plans.find((p) => p.side === side);
        const candidate = result.limitPlans?.find((p) => p.side === side);
        // Levels and expiration belong to the original proposal, not to each UI refresh.
        const keep = old && old.expiresAt > now && (same || (!old.touched && candidate &&
          Math.abs(old.entry - candidate.entry) < 0.01 && old.grade === candidate.grade));
        const plan = keep ? old : !same && usable(candidate, price, now) ? { ...candidate, tf } : null;
        if (!plan) continue;
        if (isTouched(plan, price, price)) plan.touched = true;
        plan.distance = Math.abs(price - plan.entry);
        plans.push(plan);
      }
      result.limitPlans = plans;
      const stop = result.signal.endsWith("_STOP") ? result.setup.entry : null;
      const triggered = Boolean(stop && (result.setup.triggered ||
        (result.activeSide === "BUY" ? price >= stop : price <= stop) ||
        (same && prev.triggered && prev.side === result.activeSide && prev.stop === stop)));
      if (triggered) result.setup.triggered = true;
      rows.set(tf, { bar, source, plans, stop, triggered, setup: { entry: result.setup.entry, sl: result.setup.sl }, signal: result.signal, side: result.activeSide,
        closedTime: result.frame.closedTime, close: result.frame.close });
    }
    // Recalculate all watched frames from the same price and closed H1/H4 windows.
    function refresh(frames, selected, price, source, now, opts = {}) {
      if (!Number.isFinite(price) || !current(frames["4h"], "4h", now)) return;
      for (const tf of Object.keys(periods)) {
        if (tf === selected || !current(frames[tf], tf, now)) continue;
        if (periods[tf] < periods["1h"] && !current(frames["1h"], "1h", now)) continue;
        const result = Engine.analyzeMarket({ ...opts, ltfCandles: frames[tf], interval: tf, livePrice: price,
          h4Candles: frames["4h"], h1Candles: periods[tf] < periods["1h"] ? frames["1h"] : null, nowMs: now });
        put(tf, result, price, source, now);
      }
    }
    function html(selected, journal, fresh, now = Date.now(), cost = 0) {
      const priceText = (value) => Number(value) > 0 && Number.isFinite(Number(value)) ? Number(value).toFixed(2) : "—";
      const levels = (p, separator) => [priceText(p.entry), "SL " + priceText(p.sl), "TP1 " + priceText(p.tp1), "TP2 " + priceText(p.tp2)].join(separator);
      const titles = '<div class="mx-line mx-label"><span>Khung</span><span>Tín hiệu</span><span>Buy limit</span><span title="SELL LIMIT M5 chỉ để theo dõi">Sell limit</span></div>';
      const body = Object.keys(periods).map((tf) => {
        const row = rows.get(tf);
        const ok = fresh && row && row.bar <= now && now < row.bar + periods[tf];
        const cell = (side) => {
          const p = ok && row.plans.find((v) => v.side === side && v.expiresAt > now);
          if (!p) return "<span>—</span>";
          const saved = Shared.hasOpenLimitPlan(journal, p, tf);
          return `<span class="mx-${side}">${saved ? "✓ " : ""}${p.touched ? "Đã chạm<br>" : ""}${levels(p, "<br>")}</span>`;
        };
        const status = !ok ? "—" : row.triggered ? "Qua giá" : /^(BUY|SELL)/.test(row.signal) && Shared.costBlocked(row.setup, cost) ? "Phí cao" : row.signal === "NEWS_WAIT" ? "Tin" :
          row.signal.startsWith("BUY") ? "BUY" : row.signal.startsWith("SELL") ? "SELL" : "Chờ";
        return `<button type="button" class="mx-line" data-frame="${tf}" aria-pressed="${tf === selected}"><b>${label(tf)}</b><span class="mx-${status === "BUY" || status === "SELL" ? status : "neutral"}">${status}</span>${cell("BUY")}${cell("SELL")}</button>`;
      }).join("");
      const pending = journal.filter((p) => p.status === "PENDING" && ["SELL_LIMIT", "BUY_LIMIT"].includes(p.signal) && p.expiresAt > now)
        .map((p) => {
          const tf = String(p.tf).toLowerCase().replace(/^([mh])(\d+)$/, "$2$1");
          return Object.hasOwn(periods, tf) ? `${label(tf)} ${p.signal.replace("_", " ")} · ${levels(p, " · ")}` : "";
        }).filter(Boolean);
      return titles + body + (pending.length ? `<div class="mx-saved">Đang chờ<br>${pending.join("<br>")}</div>` : "");
    }
    return { put, refresh, tick, html, get: (tf) => rows.get(tf), clear: () => rows.clear() };
  }
  // Small price trace from actual closed candles plus the current quote.
  function chart(el, closes, price, tf) {
    const points = [...(closes || []).slice(-36), price];
    if (points.length < 3 || !points.every(Number.isFinite)) { el.replaceChildren(); return; }
    const low = Math.min(...points), high = Math.max(...points);
    const move = price - points[0];
    const xy = points.map((p, i) => [4 + 310 * i / (points.length - 1), 47 - 41 * (p - low) / (high - low || 1)]);
    const path = xy.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" ");
    const id = el.id + "-fill";
    el.innerHTML = `<div class="mx-range"><span>${label(tf)} · ${points.length - 1} nến</span><b class="mx-${move >= 0 ? "BUY" : "SELL"}">${move >= 0 ? "+" : ""}${move.toFixed(2)} USD</b></div>
      <svg viewBox="0 0 320 54" preserveAspectRatio="none" class="mx-${move >= 0 ? "BUY" : "SELL"}" role="img" aria-label="Giá từ ${points[0].toFixed(2)} đến ${price.toFixed(2)}">
      <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path d="M4 54 L${path} L314 54 Z" fill="url(#${id})"/>
      <path d="M4 ${xy[0][1]} H316" stroke="currentColor" stroke-dasharray="3 4" opacity=".32"/>
      <polyline points="${path}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="314" cy="${xy.at(-1)[1]}" r="3" fill="currentColor"/></svg>`;
  }
  // Hold incoming ticks until the gap BEFORE the first resumed tick has been processed.
  // A candle spanning the last saved tick can contain a high/low seen before an order existed.
  function journalStream({ trades, lastChecked, history, persist, apply }) {
    let queue = null;
    const minute = periods["1m"];
    async function recover(since, until) {
      let timer;
      let bars;
      try {
        bars = await Promise.race([history(), new Promise((resolve) => {
          timer = setTimeout(() => resolve([]), 6500);
        })]);
      } catch (_) { bars = []; }
      finally { clearTimeout(timer); }
      const candles = (bars || []).filter((c) => validBar(c) && c.time >= since && c.time + minute <= until);
      let changed = false;
      for (const t of trades()) {
        if (Shared.isFinal(t) || t.createdAt >= until) continue;
        let cursor = Math.max(since, t.createdAt);
        for (const c of candles) {
          if (c.time < cursor) continue;
          if (c.time > cursor) t.gapUnverified = true;
          cursor = c.time + minute;
          if (Shared.stepTrade(t, { hi: c.high, lo: c.low, open: c.open, close: c.close, now: cursor })) changed = true;
          if (Shared.isFinal(t)) break;
        }
        if (cursor < until && !Shared.isFinal(t)) t.gapUnverified = true;
        if (t.gapUnverified) changed = true;
      }
      if (changed) persist();
    }
    return (hi, lo, now, close) => {
      if (queue) { queue.push([hi, lo, now, close]); return; }
      const since = lastChecked();
      if (!since || now - since < minute || !trades().some((t) => !Shared.isFinal(t))) {
        return apply(hi, lo, now, close);
      }
      queue = [[hi, lo, now, close]];
      return recover(since, now).finally(() => {
        const pending = queue;
        queue = null;
        for (const tick of pending) apply(...tick);
      });
    };
  }
  const api = { createBook, periods, current, usable, validBar, chart, journalStream };
  root.XauMarket = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
