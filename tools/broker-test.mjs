import assert from "node:assert/strict";
import B from "../broker.js";
const options={account:"Demo",zone:"+02:00",contract:100,usd:true};
const at=Date.parse("2026-12-01T08:00:00Z");
const row={id:"signal",at,side:"BUY",entry:4020,sl:4015,legs:[{expiresAt:at+600000}]};
const db={rows:[structuredClone(row)]};
const head="Ticket;Open Time;Type;Size;Item;Price;Close Time;Price;Commission";
const line='100;2026.12.01 10:02:00;buy;0,10;XAUUSD;4020;2026.12.01 11:00:00;4025;-0,70';
const csv=[head,line,line].join("\n");
const preview=(data,source=csv,opts=options)=>B.preview(data,source,opts);
assert.equal(preview({rows:[row,row]}).matches.length,0);
assert.equal(preview(db,csv,{...options,zone:""}).matches.length,0);
const found=preview(db).matches;
assert.equal(found.length,1);
assert.equal(B.apply(db,found),1);
assert.equal(B.apply(db,found),0);
assert.equal(preview(db).matches.length,0);
assert.equal(db.rows[0].broker.exitAverage,4025);
assert.ok(Math.abs(db.rows[0].broker.fee-0.07)<1e-8);
assert.equal(preview({rows:[{...row,broker:{fill:4020}}]}).matches.length,0);
assert.throws(()=>B.parse(csv+'"',options.zone));
assert.equal(B.parse(csv.replaceAll("XAUUSD","EURUSD"),options.zone).positions.length,0);
const html='<table>'+[head,line].map(l=>'<tr>'+l.split(';').map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</table>';
assert.equal(B.parse(html,options.zone).positions[0].fill,4020);
const deals=["Deal,Position ID,Time,Type,Direction,Volume,Symbol,Price,Commission",
"1,500,2026-12-01T08:01Z,buy,in,0.10,XAUUSD,4020,-0.3",
"2,500,2026-12-01T09:01Z,sell,out,0.04,XAUUSD,4025,-0.12",
"3,500,2026-12-01T09:03Z,sell,out,0.06,XAUUSD,4030,-0.18"];
assert.equal(B.parse(deals.slice(0,3).join("\n"),"").positions.length,0);
const dest={rows:[structuredClone(row)]};
assert.equal(B.apply(dest,preview(dest,deals.join("\n"),{...options,usd:false}).matches),1);
assert.ok(Math.abs(dest.rows[0].broker.exitAverage-4028)<1e-8);
assert.equal(dest.rows[0].broker.fee,undefined);
const mt5Deals=["Deal;Position ID;Time;Type;Direction;Volume;Symbol;Price;Commission",
  "100;500;2026.12.01 10:01:00;buy;in;0.1;XAUUSD;4020;-0.3",
  "101;500;2026.12.01 11:01:00;sell;out;0.1;XAUUSD;4025;-0.2"];
const mt5Csv=(currency,contract)=>["XAU_PRO_MT5_V1;"+currency+";"+contract,...mt5Deals].join("\r\n");
for(const currency of ["EUR","USD"]){
  const db5={rows:[structuredClone(row)]};
  const result=preview(db5,mt5Csv(currency,50),{...options,usd:currency!=="USD",contract:100});
  assert.deepEqual(result.mt5,{currency,contract:50});
  assert.equal(B.apply(db5,result.matches),1);
  assert.equal(db5.rows[0].broker.fee,currency==="USD"?0.1:undefined);
  assert.equal(preview(db5,mt5Csv(currency,50)).matches.length,0);
}
assert.throws(()=>preview({rows:[row]},mt5Csv("USD",0)));
assert.throws(()=>preview({rows:[row]},mt5Csv("USD",50),{...options,zone:""}));
console.log("OK · positions CSV/HTML, deals, partial exits, duplicates, timezone, ambiguous rows and manual records");
