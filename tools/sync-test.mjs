// Deterministic tests of the cross-timeframe display, quote safety and forecast races.
import assert from "node:assert/strict";
import Shared from "../shared.js";
import "../pa.js";
import "../engine.js";
import Market from "../market.js";
import Forecast from "../forecast.js";

const now = Date.parse("2026-10-14T13:00:00Z");
const plan = { side: "SELL", signal: "SELL_LIMIT", entry: 4010, sl: 4015, tp1: 4005, tp2: 4000, expiresAt: now + 600000 };
const buy = { side: "BUY", signal: "BUY_LIMIT", entry: 3990, sl: 3985, tp1: 3995, tp2: 4000, expiresAt: now + 600000 };
const frame = (tf, when = now) => ({ frame: { openTime: when, tf }, setup: {}, signal: "WAIT", limitPlans: [plan, buy] });
const book = Market.createBook();
assert.ok(Market.usable(plan, 4000, now));
assert.ok(!Market.usable(plan, 4011, now));
assert.ok(!Market.usable(plan, 4000, plan.expiresAt));
assert.ok(!Market.usable({ ...plan, sl: 4000 }, 4000, now));
assert.ok(!Market.usable(buy, 3988, now));
assert.ok(!Market.usable(buy, NaN, now));
for (const tf of Object.keys(Market.periods)) {
  const result = frame(tf);
  book.put(tf, result, 4000, "XAUUSDT", now);
  assert.equal(result.limitPlans[0].tf, tf);
}
const revised = frame("5m");
revised.limitPlans[0] = { ...plan, entry: 4011, expiresAt: now + 900000 };
book.put("5m", revised, 4002, "XAUUSDT", now + 1000);
assert.equal(revised.limitPlans[0].entry, 4010);
assert.equal(revised.limitPlans[0].expiresAt, plan.expiresAt);
const pending = { ...plan, tf: "M5", status: "PENDING", createdAt: now };
assert.ok(Shared.hasOpenLimitPlan([pending], plan, "15m"));
assert.ok(!Shared.hasOpenLimitPlan([pending], buy, "5m"));
assert.ok(!Shared.hasOpenLimitPlan([pending], { ...plan, sl: 4018 }, "15m"));
const matrix = book.html("5m", [pending], true, now);
assert.match(matrix, /3990.00<br>SL 3985.00<br>TP1 3995.00<br>TP2 4000.00/);
assert.match(matrix, /4010.00<br>SL 4015.00<br>TP1 4005.00<br>TP2 4000.00/);
assert.match(matrix, /M5 SELL LIMIT · 4010.00 · SL 4015.00 · TP1 4005.00 · TP2 4000.00/);
assert.match(book.html("5m", [{ ...pending, tp2: null }], false, now), /TP2 —/);
assert.doesNotMatch(book.html("5m", [], false, now), /4010/);
book.tick(4011, 4000);
for (const tf of Object.keys(Market.periods)) {
  const replay = frame(tf);
  book.put(tf, replay, 4000, "XAUUSDT", now + 5000);
  assert.equal(replay.limitPlans[0].touched, true);
  assert.ok(!Market.usable(replay.limitPlans[0], 4000, now));
  assert.ok(Market.usable(replay.limitPlans[1], 4000, now));
}
assert.equal(Shared.stepTrade(pending, { hi: 4011, lo: 4000, now: now + 5000 }), "FILL");
assert.equal(Shared.stepTrade(pending, { hi: 4010, lo: 4005, now: now + 6000 }), "TP1");
assert.equal(Shared.stepTrade(pending, { hi: 4005, lo: 4000, now: now + 7000 }), "TP2");
assert.equal(pending.rMultiple, 1.5);
const newer = frame("5m", now + 300000);
book.put("5m", newer, 4000, "XAUUSDT", now + 300000);
book.put("5m", frame("5m"), 4000, "XAUUSDT", now + 300000);
assert.equal(book.get("5m").bar, now + 300000);
const stop = { ...frame("1m"), signal: "SELL_STOP", activeSide: "SELL", setup: { entry: 3994 } };
book.put("1m", stop, 4000, "XAUUSDT", now);
book.tick(4000, 3993);
book.put("1m", stop, 4000, "XAUUSDT", now + 1000);
assert.equal(stop.setup.triggered, true);
const bars = Array.from({ length: 60 }, (_, i) => ({ time: now - (59 - i) * 60000, open: 4000, low: 3999, high: 4001, close: 4000 }));
assert.equal(Market.current(bars, "1m", now), true);
assert.equal(Market.current(bars, "1m", now + 60000), false);

// The first resumed live price has already crossed SL. Resolve the missed fill
// and TP1 before applying it (break-even for the runner, not a full loss).
const missed = { ...plan, createdAt: now, status: "PENDING" };
const caught = [];
const stream = Market.journalStream({
  trades: () => [missed], lastChecked: () => now, persist: () => {},
  history: async () => [
    { time: now - 60000, open: 4000, high: 4020, low: 3990, close: 4000 },
    { time: now, open: 4000, high: 4011, low: 4000, close: 4009 },
    { time: now + 60000, open: 4009, high: 4009, low: 4004, close: 4008 },
    { time: now + 120000, open: 4008, high: 4008, low: 3998, close: 3999 }
  ],
  apply: (hi,lo,time) => caught.push(Shared.stepTrade(missed, { hi, lo, now: time }))
});
const gap = stream(4016, 4016, now + 120000);
stream(3999, 3999, now + 120001);
await gap;
assert.deepEqual(caught, ["BE", null]);
assert.equal(missed.status, "TP1_BE");
assert.equal(missed.rMultiple, 0.5);
assert.ok(!missed.gapUnverified);
const uncertain = { ...plan, createdAt: now, status: "PENDING" };
const offline = Market.journalStream({
  trades: () => [uncertain], lastChecked: () => now, persist: () => {},
  history: async () => { throw Error("offline"); },
  apply: (hi, lo, time) => Shared.stepTrade(uncertain, { hi, lo, now: time })
});
await offline(4011, 4011, now + 120000);
assert.equal(uncertain.gapUnverified, true);
assert.equal(uncertain.status, "ACTIVE");
assert.equal(Shared.stepTrade({ ...uncertain, status: "PENDING" }, { hi: 4011, lo: 4011, now: now - 1 }), null);

// Switch M5 -> H1 -> M5 before either earlier response arrives.
let active = { tf: "5m", closedTime: now - 300000, close: 4000, feed: "XAUUSDT" };
const pendingRequests = [];
const view = Forecast.createView({ active: () => active, mini: {}, panel: {}, text: {}, visible: () => false, label: String,
  request: (tf, feed) => new Promise((resolve) => {
    const to = active.closedTime;
    pendingRequests.push(() => resolve({ tf, feed, to, mainIdx: 0, bars: 2000, k: 60,
      horizons: [{ label: "1h", median: 1, pUp: 0.6, q10: -10, q90: 10 }], verdict: { trust: "thấp" } }));
  })
});
const a = view.sync();
active = { ...active, tf: "1h", closedTime: now - 3600000, close: 3995 };
const b = view.sync();
active = { ...active, tf: "5m", closedTime: now - 300000, close: 4001 };
const c = view.sync();
pendingRequests[2](); await c;
pendingRequests[1](); await b;
pendingRequests[0](); await a;
assert.match(view.context(), /3991\.0-4011\.0/);
active.close = 4020;
await view.sync();
assert.match(view.context(), /3991\.0-4011\.0/);
active.closedTime += 300000;
assert.equal(view.context(), null);
view.reset();
assert.equal(view.context(), null);

const realDate = Date.now;
Date.now = () => now;
try {
  const fake = async (path) => {
    const url = new URL(path, "https://example.test");
    assert.equal(url.searchParams.get("interval"), "1h");
    assert.equal(url.searchParams.get("symbol"), "XAUUSDT");
    const start = Number(url.searchParams.get("startTime"));
    const end = Number(url.searchParams.get("endTime"));
    const rows = [];
    for (let t = start; t <= end; t += 3600000) rows.push([t,4000,4001,3999,4000]);
    rows.push([now,9999,9999,9999,9999]);
    return rows;
  };
  const h4 = await Forecast.loadHistory("4h", null, fake, Shared.isGoldMarketOpen);
  assert.ok(h4.candles.length > 900);
  assert.ok(h4.candles.every((bar) => bar.time === Shared.h4StartNy(bar.time) && bar.time + 14400000 <= now && bar.close === 4000));
  const again = await Forecast.loadHistory("4h", h4, fake, Shared.isGoldMarketOpen);
  assert.deepEqual(again.candles, h4.candles);
} finally { Date.now = realDate; }
console.log("OK: 6 timeframes, LIMIT and STOP lifecycle, stale quotes, forecast races, H4 and closed bars");
