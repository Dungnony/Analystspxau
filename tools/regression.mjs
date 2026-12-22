// Offline checks. Run with node tools/regression.mjs from the project root.
import assert from "node:assert/strict";
import Shared from "../shared.js";
import PA from "../pa.js";
import Engine from "../engine.js";
import Gemini from "../gemini.js";

const now = Date.parse("2026-10-14T13:00:00Z");
const options = { now, oneAtATime: true, maxLossPerDay: 2 };
const closed = { tf: "5M", side: "BUY", entry: 4000, createdAt: now - 60000, status: "CANCELLED" };
const res = { activeSide: "BUY", setup: { entry: 4001 } };
assert.equal(Shared.signalGate([closed], res, "5M", options).code, "DUPLICATE");
assert.equal(Shared.signalGate([closed], res, "1M", options).blocked, false);
assert.equal(Shared.signalGate([closed], res, "5M", { ...options, now: closed.createdAt + 1800000 }).blocked, false);
assert.equal(Shared.signalGate([], { ...res, setup: { triggered: true } }, "5M", options).code, "MISSED");
assert.equal(Shared.signalGate([{ ...closed, status: "ACTIVE" }], res, "5M", options).code, "HAS_OPEN");
const loss = { ...closed, status: "SL", closedAt: now };
assert.equal(Shared.signalGate([loss, loss], res, "5M", options).code, "DAY_STOP");

for (const [tf, ratio] of [["5m", 1], ["15m", 0.9], ["1m", 0.9]]) {
  for (const side of ["BUY", "SELL"]) {
    const dir = side === "BUY" ? 1 : -1;
    const entry = 4000;
    const risk = PA.scalpRisk(side, entry, { lo: 3996, hi: 4004 }, 2, PA.riskFor(tf));
    assert.equal(risk.tp1, entry + dir * ratio * 5);
    assert.equal(risk.tp2, entry + dir * 10);
    const trade = { ...risk, side, entry, status: "ACTIVE" };
    const range = {hi:Math.max(entry,trade.tp1)+0.1,lo:Math.min(entry,trade.tp1)-0.1,now};
    const reversed = {...trade};
    assert.equal(Shared.stepTrade(reversed, {...range,close:entry}), "BE");
    assert.equal(reversed.closedAt, now);
    assert.equal(reversed.hitTp1, true);
    assert.equal(reversed.rMultiple, ratio/2);
    assert.equal(Shared.stepTrade({...trade}, {...range,close:entry+dir}), "TP1");
    assert.equal(Shared.stepTrade({...trade}, range), "TP1");
    const tick = (price) => ({ hi: price, lo: price, now });
    const stop = { ...trade };
    assert.equal(Shared.stepTrade(stop, { hi: 4010, lo: 3990, now }), "SL");
    assert.equal(stop.rMultiple, -1);
    assert.equal(Shared.stepTrade(trade, tick(trade.tp1)), "TP1");
    assert.equal(Shared.journalStats([trade]).closed, 0);
    const runner = { ...trade };
    assert.equal(Shared.stepTrade(trade, tick(entry)), "BE");
    assert.equal(trade.rMultiple, ratio / 2);
    assert.equal(Shared.stepTrade(runner, tick(trade.tp2)), "TP2");
    assert.equal(runner.rMultiple, 1 + ratio / 2);
    assert.equal(Shared.stepTrade(runner, tick(trade.sl)), null);
    const pending = { ...trade, status: "PENDING", entryType: "STOP", hitTp1: false, createdAt: now };
    const open = entry + dir;
    assert.equal(Shared.stepTrade(pending, { ...tick(open), open }), "FILL");
    assert.equal(pending.entry, open);
    assert.equal(pending.tp1, open + dir * 6 * ratio);
  }
}
assert.equal(PA.riskFor("5m", { tp1R: 0.9 }).tp1R, 0.9);
assert.equal(Shared.costBlocked({entry:4000,sl:3995},0.50), true);
assert.equal(Shared.costBlocked({entry:4000,sl:3995},0.49), false);
assert.equal(Shared.watchOnly({side:"SELL"}, "M5"), true);
assert.equal(Shared.signalGate([{ ...closed, tf: "M5" }], res, "5m", options).code, "DUPLICATE");
assert.equal(Shared.watchOnly({side:"SELL"}, "5m"), true);
assert.equal(Shared.watchOnly({side:"SELL"}, "15m"), false);
const current = { autoStrategy: "PA_V3.9.3", tf: "M5", status: "TP1_BE", rMultiple: 0.3 };
assert.match(Shared.m5Summary([current, closed, loss, { ...current, tf: "5M", status: "SL", rMultiple: -1 },
  { ...current, tf: "M1" }, { ...current, autoStrategy: null }, { ...current, status: "RUN_TP2" }]), /1\/2 .*-0\.70R/);

// Rising swing highs/lows on H1 and H4, ending in a completed M5 pin bar.
function candles(step) {
  return Array.from({ length: 121 }, (_, i) => {
    const p = 4000 + (i - 120) * 0.25 + 2 * Math.sin(i * Math.PI / 5);
    return { time: now + (i - 120) * step, open: p, high: p + 1, low: p - 1, close: p + 0.2, volume: 1 };
  });
}
const args = { interval: "5m", nowMs: now, livePrice: 4001, ltfCandles: candles(300000),
  h4Candles: candles(14400000), h1Candles: candles(3600000) };
Object.assign(args.ltfCandles.at(-2), { low: 3995, open: 4000, high: 4002, close: 4001 });
Object.assign(args.ltfCandles.at(-1), { open: 4001, high: 4001, low: 4001, close: 4001 });
const result = Engine.analyzeMarket(args);
assert.equal(result.signal, "BUY_STOP");
assert.equal(result.rawContextForAI.priceAction.rules.tp1R, 1);
assert.equal(Shared.rrText(result.setup.entry, result.setup.sl, result.setup.tp1), "1:1");
assert.ok(!JSON.stringify(result.analysis).includes("${PA."));
assert.equal(Engine.analyzeMarket({ ...args, nowMs: now + 300000 }).signal, "WAIT");
assert.equal(Engine.analyzeMarket({ ...args, h1Candles: args.h1Candles.slice(-8) }).signal, "WAIT");
const ai = Gemini.mergeResult(result, { signal: "BUY", entry: 4001, sl: 3996, confidence: 80 }, {});
assert.equal(ai.setup.tp1, 4006);
console.log("OK: PA, M5, stale feeds, duplicate signals, daily limits, fills, targets, journal and AI");
