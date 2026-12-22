const assert=require("node:assert/strict");
require("../broker.js");
const {readSignal,compare}=require("../mt5/signal-report.js");
const scope="123-0041-0042", bar=Date.UTC(2026,11,1,8,0);
const header="BarUTCms;AlertUTCms;ExpiryUTCms;Side;Bid;Ask;Spread;Entry;SL;TP1;TP2;Pattern;SMC;HistoricalWins;HistoricalRate";
const file=["XAU_PRO_SIGNAL_V1;"+scope,header,[bar,bar+1000,bar+600000,"BUY_STOP",4019,4019.5,.5,4020,4015,4025,4030,"PIN","Sweep","33/53","62.3%"].join(";")].join("\r\n");
const signal=readSignal(file);
const deals=["XAU_PRO_MT5_V1;USD;100","XAU_PRO_SCOPE;"+scope,
  "Deal;Position ID;Time;Type;Direction;Volume;Symbol;Price;Commission",
  "20;10;2026.12.01 10:01:00;buy;in;0.1;XAUUSD;4020.25;-0.2",
  "21;10;2026.12.01 10:03:00;sell;out;0.1;XAUUSD;4025.25;-0.2"].join("\n");
const report=compare([signal,signal],deals,"+02:00");
assert.equal(report.rows.length,1);assert.equal(report.rows[0].broker.fill,4020.25);
assert.equal(report.rows[0].broker.fee,.04);assert.equal(report.errors.length,0);
assert.throws(()=>compare([signal],deals.replace(scope,"111-0041-0042"),"+02:00"));
const legacy=deals.replace("XAU_PRO_SCOPE;"+scope+"\n","");
assert.throws(()=>compare([signal],legacy,"+02:00"));
assert.ok(compare([signal],legacy,"+02:00",true).rows[0].broker);
assert.equal(compare([signal],deals,"+03:00").rows[0].broker,undefined);
assert.equal(compare([signal,{...signal,id:"second"}],deals,"+02:00").errors.length,1);
assert.throws(()=>readSignal(file.replace("BUY_STOP","BOGUS")));
assert.equal(compare([signal],"","").rows.length,1);
console.log("PASS MT5 signal CSV, deduplication, account isolation, weighted fills, timezone, legacy and ambiguity");
