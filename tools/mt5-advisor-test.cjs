const assert=require("node:assert/strict");
const fs=require("node:fs");
const {evaluate}=require("../mt5/advisor.cjs");
const Shared=require("../shared.js");
const {reference,qualifies}=require("../mt5/eligibility.cjs");
const buy=reference("BUY");
assert(qualifies(buy,55));
assert(!qualifies(buy,100));
assert(!qualifies(reference("SELL"),55));
const source=fs.readFileSync("dist/retest-3.9-20261216/xau-plus-dec15.csv","utf8").trim().split(/\r?\n/).slice(1);
const data=source.map(l=>l.split(",").map(Number)).filter(b=>Shared.isGoldMarketOpen(b[0]));
const fmt=c=>[c.time,c.open,c.high,c.low,c.close,c.volume];
function aggregate(rows,start){
  const out=[];
  for(const [time,open,high,low,close,volume] of rows){
    const key=start(time), prev=out.at(-1);
    if(prev?.time===key){prev.high=Math.max(prev.high,high);prev.low=Math.min(prev.low,low);prev.close=close;prev.volume+=volume;}
    else out.push({time:key,open,high,low,close,volume});
  }
  return out.slice(-300).map(fmt);
}
const trades=JSON.parse(fs.readFileSync("dist/mt5-alerts-2026.json")).trades;
let generated=false;
for(const trade of trades){
  const now=trade.createdAt, known=data.filter(r=>r[0]<=now);
  const live=known.at(-1).slice(),bid=live[1];
  live[2]=live[3]=live[4]=bid;live[5]=0;known[known.length-1]=live;
  const input={tick:now,bid,ask:bid+0.01,minRate:55,m5:known.slice(-300),
    h1:aggregate(known,t=>Math.floor(t/3600000)*3600000),h4:aggregate(known,Shared.h4StartNy)};
  const reply=evaluate(input,now);
  if(!reply.startsWith("SIGNAL\t"))continue;
  const fields=reply.split("\t");
  assert.equal(fields.length,12);
  assert.equal(fields[2],trade.signal);
  assert.equal(Number(fields[3]),trade.entry);
  for(const patch of [{tick:now-20000},{ask:bid+1},{minRate:100}])assert.match(evaluate({...input,...patch},now),/^WAIT\t/);
  generated=true;break;
}
assert(generated,"expected a real PA + SMC setup from a closed-bar replay");
console.log("PASS broker snapshot -> MT5 alert fields, levels, stale tick, spread and rate gates");
