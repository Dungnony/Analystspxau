"use strict";
function btcSnapshot(rows, ticker, period, now, observations = new Map()) {
  const slot = Math.floor(now / (period * 1000)) * period;
  const stamp = Date.parse(ticker?.time);
  const bid = Number(ticker?.bid), ask = Number(ticker?.ask);
  if (!Number.isFinite(stamp) || stamp < slot*1000 || stamp > now + 2000 || now - stamp >= 15000 ||
      !Number.isFinite(ask) || !(bid > 0 && ask >= bid)) throw Error("Giá BTC/USD chưa đồng bộ");
  const bars = rows.slice().sort((a,b) => b[0]-a[0]).slice(0,22);
  if (bars.length !== 22 || bars.some(([t,l,h,o,c], i) => t !== slot-i*period ||
      ![l,h,o,c].every(Number.isFinite) || !(l > 0 && l <= Math.min(o,c) && h >= Math.max(o,c)))) throw Error("Đang chờ nến BTC/USD đồng bộ");
  const [live, last, ...prior] = bars;
  const previous = observations.get(period);
  if (previous && (slot < previous.slot || stamp < previous.stamp)) throw Error("Giá BTC/USD chưa đồng bộ");
  const sameBar = previous?.slot === slot;
  const low = Math.min(live[1], ask, sameBar ? previous.low : Infinity);
  const high = Math.max(live[2], bid, sameBar ? previous.high : -Infinity);
  observations.set(period, {slot, stamp, low, high});
  const top = Math.max(...prior.map(b => b[2])), bottom = Math.min(...prior.map(b => b[1]));
  const buy = last[4] > top;
  let plan = null;
  if (buy || last[4] < bottom) {
    const entry = buy ? top : bottom, sl = buy ? last[1] : last[2];
    const risk = Math.abs(entry-sl), sign = buy ? 1 : -1;
    const untouched = buy ? low > entry : high < entry;
    if (untouched && sign*(entry-sl)>0 && ask-bid < risk*0.1 && entry+sign*2*risk>0)
      plan = {side:buy?"BUY LIMIT":"SELL LIMIT", entry, sl, tp1:entry+sign*risk, tp2:entry+sign*2*risk};
  }
  return {bid, ask, stamp, expires: Math.min(stamp+15000,(slot+period)*1000), plan};
}
if (typeof module !== "undefined") module.exports = btcSnapshot;
if (typeof document !== "undefined") {
  const el = id => document.getElementById(id);
  const fields = ["entry","sl","tp1","tp2"];
  const native = location.hostname === "appassets.androidplatform.net";
  if (native) { el("mt5").hidden=false; el("mt5").style.display="inline-block"; }
  if (location.protocol === "chrome-extension:") el("gold").href="https://www.tradingview.com/chart/?symbol=OANDA%3AXAUUSD";
  let current, generation=0, timer;
  const observations = new Map();
  function render(data, status) {
    current=data;
    el("status").textContent=status || data?.plan?.side || "Chờ tín hiệu";
    el("quote").textContent=data ? data.bid.toFixed(2)+" / "+data.ask.toFixed(2) : "—";
    el("updated").textContent=data ? "Bid / Ask · "+new Date(data.stamp).toLocaleTimeString("vi-VN") : "";
    for (const key of fields) el(key).textContent=data?.plan?.[key].toFixed(2) || "—";
    el("copy").disabled=!data?.plan;
  }
  async function get(path) {
    const r=await fetch("https://api.exchange.coinbase.com/products/BTC-USD/"+path,{cache:"no-store",signal:AbortSignal.timeout(7000)});
    if (!r.ok) throw Error("Coinbase chưa trả dữ liệu");
    return r.json();
  }
  async function refresh(id) {
    const period=Number(el("frame").value);
    try {
      const [rows, ticker]=await Promise.all([get("candles?granularity="+period),get("ticker")]);
      if (id===generation) render(btcSnapshot(rows,ticker,period,Date.now(),observations));
    } catch (error) {
      if (id===generation) render(null,error.message.startsWith("Đang") || error.message.startsWith("Giá BTC") ? error.message : "Mất dữ liệu BTC/USD");
    }
    if (id===generation) timer=setTimeout(()=>refresh(id),5000);
  }
  function restart() {
    clearTimeout(timer); generation++;
    const offline = navigator.onLine === false;
    render(null,offline ? "Mất kết nối mạng" : "Đang tải giá…");
    if (!offline && !document.hidden) refresh(generation);
  }
  window.__xauMt5Levels = () => navigator.onLine !== false && current?.plan && Date.now()<current.expires ?
    ["BTCUSD "+el("frame").selectedOptions[0].text+" "+current.plan.side,...fields.map(k=>k.toUpperCase()+" "+current.plan[k].toFixed(2))].join("\n") : "";
  el("copy").onclick=async()=>{
    const text=window.__xauMt5Levels(); if (!text) return;
    try { await navigator.clipboard.writeText(text); el("updated").textContent="Đã sao chép"; }
    catch { el("updated").textContent="Hãy sao chép các mức giá trên màn hình"; }
  };
  window.__xauBack=()=>{location.href=el("gold").href; return true};
  setInterval(()=>{if(current && Date.now()>=current.expires) render(null,"Đang chờ cập nhật giá");},500);
  el("frame").onchange=restart;
  document.addEventListener("visibilitychange",restart);
  window.addEventListener("offline",restart);
  window.addEventListener("online",restart);
  restart();
}
