const assert = require("node:assert/strict");
const snapshot = require("../mobile/btc.js");
const period = 300, slot = 1800000000, now = slot * 1000 + 500;
const quote = { bid:110, ask:110.05, time:new Date(now).toISOString() };
const rows = Array.from({length:22}, (_,i)=>[slot-i*period,95,105,99,101]);
rows[0]=[slot,109,111,110,110];
rows[1]=[slot-period,100,111,101,110];
const read = (bars=rows, ticker=quote) => snapshot(bars,ticker,period,now);
assert.deepEqual(read().plan,{side:"BUY LIMIT",entry:105,sl:100,tp1:110,tp2:115});
const inverse=rows.map(([t,l,h,o,c])=>[t,200-h,200-l,200-o,200-c]);
assert.deepEqual(read(inverse,{...quote,bid:90,ask:90.05}).plan,{side:"SELL LIMIT",entry:95,sl:100,tp1:90,tp2:85});
assert.equal(read([[slot,104,111,110,110],...rows.slice(1)]).plan,null);
assert.equal(read(rows,{...quote,ask:111}).plan,null);
assert.throws(()=>read(rows.slice(1)));
assert.throws(()=>read(rows,{...quote,time:new Date(now-16000).toISOString()}));
assert.throws(()=>read(rows,{...quote,time:new Date(slot*1000-1).toISOString()}));
for (const [bars, initial, touched] of [[rows, quote, {bid:104,ask:105}], [inverse,{...quote,bid:90,ask:90.05},{bid:95,ask:96}]]) {
  const observed = new Map();
  const replay = (at, prices) => snapshot(bars, {...initial,...prices,time:new Date(at).toISOString()},period,at,observed);
  assert.ok(replay(now).plan);
  assert.equal(replay(now+1,touched).plan,null);
  assert.equal(replay(now+2).plan,null);
  assert.throws(()=>replay(now+1));
}
console.log("PASS BTC/USD buy/sell levels, spread, touched entry, missing bar and stale quote");
