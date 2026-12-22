"use strict";
const http = require("node:http");
const Shared = require("../shared.js");
const Engine = require("../engine.js");
const {reference,qualifies} = require("./eligibility.cjs");
const wait = message => "WAIT\t" + message;

function bars(input, period, now) {
  if (!Array.isArray(input) || input.length < 60 || input.length > 320) throw Error("Waiting for candle history");
  let previous = 0;
  const result = input.map(v => {
    if (!Array.isArray(v) || v.length !== 6 || !v.every(Number.isFinite)) throw Error("Invalid candle");
    const [time,open,high,low,close,volume] = v;
    if (time <= previous || time > now || low <= 0 || low > Math.min(open,close) || high < Math.max(open,close) || volume < 0) throw Error("Invalid candle sequence");
    previous=time;
    return {time,open,high,low,close,volume};
  });
  if (now >= previous + period) throw Error("Stale bars: check broker UTC offset");
  return result;
}

function evaluate(data, now=Date.now()) {
  const {tick,bid,ask,minRate}=data;
  if (![tick,bid,ask,minRate].every(Number.isFinite) || minRate<50 || minRate>100 || bid<=0 || ask<bid) return wait("Invalid quote or threshold");
  if (Math.abs(now-tick)>10000) return wait("Stale tick: check broker UTC offset");
  if (!Shared.isGoldMarketOpen(now)) return wait("Market closed");
  if (ask-bid>0.500001) return wait("Spread above 0.50 USD/oz");
  const m5=bars(data.m5,300000,now), h1=bars(data.h1,3600000,now), h4=bars(data.h4,14400000,now);
  const live=m5.at(-1);
  const r=Engine.analyzeMarket({ltfCandles:m5,h1Candles:h1,h4Candles:h4,interval:"5m",livePrice:bid,
    nowMs:now,rules:"pa",useSmcFilter:true,useNewsFilter:false,paOpts:{requireSmc:true}});
  if (!["BUY_STOP","SELL_STOP"].includes(r.signal) || r.confidence<66) return wait("Waiting for PA + directional SMC");
  const s=r.setup, buy=r.signal==="BUY_STOP";
  if (s.triggered || now>=s.expiresAt || (buy ? ask>=s.entry : bid<=s.entry) || Shared.costBlocked(s,0.5)) return wait("Setup already triggered, expired or too costly");
  const ref=reference(r.activeSide);
  if (ref.n<30) return wait("Insufficient historical sample for "+r.activeSide+": "+ref.n+"/30");
  const rate=ref.rate;
  if (!qualifies(ref,minRate)) return wait("Historical group below threshold: "+ref.wins+"/"+ref.n+" | "+rate.toFixed(1)+"%");
  return ["SIGNAL",live.time,r.signal,s.entry.toFixed(2),s.sl.toFixed(2),s.tp1.toFixed(2),s.tp2.toFixed(2),
    s.pattern.code,s.smcReason,ref.wins+"/"+ref.n,rate.toFixed(1)+"%",Math.floor(s.expiresAt/1000)].join("\t");
}
if (require.main===module) {
  const server=http.createServer((req,res)=>{
    const send=(code,msg)=>{res.writeHead(code,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"});res.end(msg);};
    if(req.headers.host!=="127.0.0.1:18765" || req.headers.origin || req.method!=="POST" || req.url!=="/m5" ||
       req.headers["content-type"]!=="application/json")return send(403,"Local MT5 requests only");
    let size=0;const chunks=[];
    req.on("data",chunk=>{size+=chunk.length;if(size<=262144)chunks.push(chunk);});
    req.on("end",()=>{
      if(size>262144)return send(413,"Payload too large");
      try{send(200,evaluate(JSON.parse(Buffer.concat(chunks).toString("utf8"))));}
      catch{send(400,wait("Invalid or stale chart history; check timeframe and UTC offset"));}
    });
  });
  server.requestTimeout=10000;
  server.on("error",e=>{console.error(e.message);process.exitCode=1;});
  server.listen(18765,"127.0.0.1",()=>console.log("XAU Pro MT5 ready at http://127.0.0.1:18765. Keep this window open."));
}
module.exports={evaluate,bars};
