#!/usr/bin/env node
/*
 * Walk-forward check of the "🔮 Dự báo" feature (forecast.js) on PAXG history.
 *
 *   node tools/forecast-eval.mjs                 # M5, same history the app reads (60 days)
 *   node tools/forecast-eval.mjs --tf 1h --days 730 --points 1500
 *   node tools/forecast-eval.mjs --tf 5m --days 365 --frac 0.6
 *
 * Every test point only searches bars before it, exactly like the app does live.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const Shared = require(path.join(ROOT, "shared.js"));
const Forecast = require(path.join(ROOT, "forecast.js"));

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
    return acc;
  }, [])
);
const tf = args.tf || "5m";
const tfMs = Forecast.TF_MS[tf];
if (!tfMs) throw new Error(`--tf phải là ${Object.keys(Forecast.TF_MS).join(", ")}`);
const bars = args.days ? Math.round((+args.days * 86400e3) / tfMs) : Forecast.HISTORY_BARS[tf];
const points = +(args.points || 1000);
const frac = +(args.frac || 0.5);

async function fetchPaxg(startMs) {
  const out = new Map();
  let endTime = Date.now();
  for (;;) {
    const url = `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${tf}&limit=1000&endTime=${endTime}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!rows.length) break;
    for (const k of rows) out.set(k[0], { time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4] });
    if (rows[0][0] <= startMs) break;
    endTime = rows[0][0] - 1;
  }
  return [...out.values()].sort((a, b) => a.time - b.time).filter((c) => c.time >= startMs && Shared.isGoldMarketOpen(c.time));
}

const pct = (v) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : "--");
const day = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

console.log(`Đang tải ${bars} nến PAXG ${tf}...`);
const candles = (await fetchPaxg(Date.now() - bars * tfMs)).slice(0, -1); // drop the live bar
const t0 = Date.now();
const f = await Forecast.run(candles, tf, { evalPoints: points, evalFrac: frac });
if (!f) throw new Error("Không đủ dữ liệu");
const e = f.eval;
console.log(`\n=========== KIỂM TRA DỰ BÁO (${tf}) ===========`);
console.log(`Dữ liệu      : ${f.bars} nến ${day(f.from)} → ${day(f.to)} UTC  (chạy ${Date.now() - t0} ms)`);
console.log(`Thử lại      : ${e.tests} điểm ${day(e.from)} → ${day(e.to)}, dự báo ${f.evalLabel} tới, mỗi lần chỉ dùng dữ liệu trước đó`);
console.log(`Đúng hướng   : ${pct(e.dirAcc)}   (đoán bừa = 50%; thị trường tự tăng ${pct(e.baseUp)} số lần)`);
console.log(`Khi tự tin   : ${pct(e.confAcc)} trong ${e.confN} lần xác suất ≥60% hoặc ≤40%`);
console.log(`Brier skill  : ${(e.brierSkill * 100).toFixed(1)}%   (>0 = tốt hơn nói 50/50)`);
console.log(`Vùng 80%     : giá thật nằm trong vùng ${pct(e.bandCover)} số lần (chuẩn ≈ 80%)`);
console.log(`Vào lệnh ≥55%: ${e.trades} lệnh SL $10 / TP $10, thắng ${pct(e.tradeWin)}, ${Number.isFinite(e.tradeR) ? e.tradeR.toFixed(3) : "--"}R/lệnh (chưa trừ spread)`);
console.log(`\nDự báo hiện tại: ${f.verdict.text} · độ tin cậy ${f.verdict.trust}`);
for (const h of f.horizons) console.log(`  ${h.label.padEnd(8)} ${pct(h.pUp)} tăng · trung vị ${h.median.toFixed(2)}$ · 80%: ${h.q10.toFixed(1)} … +${h.q90.toFixed(1)}$`);
