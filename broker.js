/* Import completed gold positions or MT-style deals with an explicit position ID.
 * All parsing and matching happens on the device. No broker credentials are used.
 */
(function(root){
  "use strict";
  const norm = s => String(s ?? "").replace(/^\uFEFF/,"").trim().toLowerCase().replace(/[_\s.()-]+/g," ");
  function csv(text){
    const headline=text.split(/\r?\n/).find(s=>/price|position|ticket|deal/i.test(s)) || text.split(/\r?\n/)[0];
    const sep=["\t",";",","].sort((a,b)=>headline.split(b).length-headline.split(a).length)[0];
    const rows=[]; let row=[],cell="",quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){
        if(quoted && text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;
      }else if(!quoted && c===sep){row.push(cell.trim());cell="";}
      else if(!quoted && (c==="\n" || c==="\r")){
        if(c==="\r" && text[i+1]==="\n")i++;
        row.push(cell.trim());if(row.some(Boolean))rows.push(row);cell="";row=[];
      }else cell+=c;
    }
    if(quoted)throw Error("Dấu ngoặc kép trong CSV chưa đóng.");
    row.push(cell.trim());if(row.some(Boolean))rows.push(row);
    return rows;
  }
  function table(text){
    if(!/<tr\b/i.test(text))return csv(text);
    const clean=text.replace(/<!--[\s\S]*?-->/g,"").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,"");
    return Array.from(clean.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),m=>
      Array.from(m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi),v=>
        v[1].replace(/<[^>]*>/g,"").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").trim()));
  }
  function number(s){
    const v=String(s??"").replace(/[\s\u00a0]/g,"");
    if(!/^[+-]?\d+(?:[.,]\d+)?$/.test(v))return NaN;
    return Number(v.replace(",","."));
  }
  function time(s,zone){
    const v=String(s).trim().replace(/^(\d{4})[.\/-](\d\d)[.\/-](\d\d)[ T]/,"$1-$2-$3T");
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/i.test(v))return NaN;
    const [year,month,day]=v.slice(0,10).split("-").map(Number);
    if(month<1 || month>12 || day<1 || day>new Date(Date.UTC(year,month,0)).getUTCDate() || Number(v.slice(11,13))>23)return NaN;
    if(/Z$|[+-]\d\d:\d\d$/i.test(v))return Date.parse(v);
    if(!/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(zone))return NaN;
    return Date.parse(v+zone);
  }
  function schema(headers){
    const h=headers.map(norm);
    const col=(...choices)=>choices.map(x=>h.indexOf(x)).find(i=>i>=0)??-1;
    const position=col("position id","position","position ticket","position #");
    const direction=col("direction","entry","entry type");
    const deal=col("deal id","deal","deal ticket");
    const raw=direction>=0 && deal>=0;
    const id=raw?position:col("ticket","position id","position","order id","trade id");
    const stamp=col("open time","time","entry time");
    const price=col("open price","price","entry price");
    const close=col("close price","exit price")>=0?col("close price","exit price"):h.indexOf("price",price+1);
    const symbol=col("symbol","item","instrument"),side=col("type","side"),size=col("lots","volume","size","quantity lots");
    if(stamp<0 || price<0 || side<0 || symbol<0 || size<0 || (!raw && (close<0 || id<0)))return null;
    return {raw,id,stamp,price,close,symbol,side,size,direction,deal,fee:col("commission","commission usd")};
  }
  function parse(text,zone){
    const positions=new Map(), deals=new Map(),bad=new Set(),errors=[];
    let s=null, found=false, seenPositions=false;
    for(const [i,c] of table(text).entries()){
      const header=schema(c);
      if(header){s=header;found=true;if(!s.raw)seenPositions=true;continue;}
      // In MT reports the positions table already contains the round trip.
      if(c.length<3){s=null;continue;}
      if(!s || (seenPositions && s.raw))continue;
      const symbol=String(c[s.symbol]).toUpperCase(),side=String(c[s.side]).toUpperCase();
      if(!/^(XAUUSD|GOLD)(?:[._-][A-Z0-9._-]+|M|C)?$/.test(symbol) || !["BUY","SELL"].includes(side))continue;
      const id=c[s.id],at=time(c[s.stamp],zone),price=number(c[s.price]),lots=number(c[s.size]);
      const fee=s.fee<0 || !String(c[s.fee]??"").trim()?null:Math.abs(number(c[s.fee]));
      const fail=message=>{if(id)bad.add(id);errors.push("Dòng "+(i+1)+" · "+message);};
      if(!id || !Number.isFinite(at) || !(price>0 && lots>0) || (fee!==null && !Number.isFinite(fee))){
        fail("Thiếu ID vị thế, thời gian/múi giờ, khối lượng hoặc giá/phí hợp lệ");continue;
      }
      if(s.raw){
        const ticket=c[s.deal],dir=norm(c[s.direction]);
        if(!ticket || !["in","out"].includes(dir)){fail("Deal thiếu ID hoặc loại khớp không hỗ trợ");continue;}
        const item={ticket,id,at,side,dir,price,lots,fee,symbol};
        const old=deals.get(ticket);
        if(old && JSON.stringify(old)!==JSON.stringify(item)){bad.add(old.id);fail("ID deal có dữ liệu xung đột");}
        else deals.set(ticket,item);
      }else{
        const exit=number(c[s.close]);
        if(!(exit>0)){fail("Vị thế chưa có giá đóng");continue;}
        const item={id,at,side,fill:price,exit,lots,fee,symbol};
        if(positions.has(id) && JSON.stringify(positions.get(id))!==JSON.stringify(item)){fail("ID vị thế trùng, số liệu khác nhau");continue;}
        positions.set(id,item);
      }
    }
    if(!found)throw Error("Không nhận ra tiêu đề lịch sử vị thế/deal. Xem định dạng trong hướng dẫn.");
    const groups=new Map();
    for(const d of deals.values()){if(!groups.has(d.id))groups.set(d.id,[]);groups.get(d.id).push(d);}
    for(const [id,group] of groups){
      if(positions.has(id))continue;
      const ins=group.filter(x=>x.dir==="in"),outs=group.filter(x=>x.dir==="out");
      const sum=(a,k)=>a.reduce((v,x)=>v+x[k],0);
      const lots=sum(ins,"lots"), closed=sum(outs,"lots");
      if(!lots || !closed || Math.abs(lots-closed)>1e-8 || group.some(x=>x.symbol!==group[0].symbol) ||
         ins.some(x=>x.side!==ins[0].side) || outs.some(x=>x.side===ins[0].side)){
        errors.push("Vị thế "+id+" · thiếu deal khớp hoặc đảo chiều");continue;
      }
      const avg=(a,qty)=>a.reduce((v,x)=>v+x.price*x.lots,0)/qty;
      positions.set(id,{id,at:Math.min(...ins.map(x=>x.at)),side:ins[0].side,fill:avg(ins,lots),exit:avg(outs,closed),
        lots,symbol:ins[0].symbol,fee:group.every(x=>x.fee!==null)?sum(group,"fee"):null});
    }
    return {positions:[...positions.values()].filter(x=>!bad.has(x.id)),errors};
  }
  function preview(db,text,options){
    const {account,zone}=options;
    let {contract,usd}=options;
    let mt5=null;
    const first=text.split(/\r?\n/,1)[0].replace(/^\uFEFF/,"");
    if(first.startsWith("XAU_PRO_MT5_")){
      const fields=first.split(";");
      if(fields.length!==3 || fields[0]!=="XAU_PRO_MT5_V1" || !/^[A-Za-z0-9]{1,12}$/.test(fields[1]))
        throw Error("Định dạng xuất XAU Pro MT5 chưa hợp lệ.");
      if(!/^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(zone))
        throw Error("Nhập độ lệch UTC của máy chủ MT5 trong giai đoạn xuất, ví dụ +02:00.");
      contract=number(fields[2]);
      usd=fields[1]==="USD";
      mt5={currency:fields[1],contract};
    }
    if(!account?.trim())throw Error("Nhập tên tài khoản demo để phân biệt ticket giữa các tài khoản.");
    if(!(Number.isFinite(contract)&&contract>0))throw Error("Kiểm tra số oz trên một lot theo broker.");
    const {positions,errors}=parse(text,zone);
    const matches=[];
    for(const p of positions){
      const exists=db.rows.some(r=>r.imports?.some(v=>v.account===account && v.id===p.id));
      if(exists){errors.push(p.id+" · đã nhập");continue;}
      const rows=db.rows.filter(r=>{
        const expiry=r.legs[0].expiresAt || r.at+600000;
        return r.side===p.side && p.at>=Math.floor(r.at/1000)*1000 && p.at<=expiry &&
          Math.abs(r.entry-p.fill)<=Math.min(1,Math.abs(r.entry-r.sl)*0.15);
      });
      if(rows.length!==1){errors.push(p.id+" · "+(rows.length?"nhiều tín hiệu phù hợp":"không có tín hiệu phù hợp"));continue;}
      const row=rows[0];
      if((row.broker && !row.broker.imported) || row.imports?.some(v=>v.account!==account || v.contract!==contract || v.usd!==usd)){
        errors.push(p.id+" · đã có dữ liệu nhập tay hoặc khác tài khoản/đơn vị");continue;
      }
      matches.push({rowId:row.id,...p,account,contract,usd});
    }
    return {matches,errors,mt5};
  }
  function apply(db,matches){
    let added=0;
    for(const m of matches){
      const r=db.rows.find(x=>x.id===m.rowId);
      if(!r || (r.broker && !r.broker.imported) || db.rows.some(x=>x.imports?.some(v=>v.account===m.account&&v.id===m.id)))continue;
      const items=r.imports||[];
      if(items.some(v=>v.account!==m.account || v.usd!==m.usd || v.contract!==m.contract))continue;
      items.push({...m});r.imports=items;
      const lots=items.reduce((n,v)=>n+v.lots,0);
      const avg=k=>items.reduce((n,v)=>n+v[k]*v.lots,0)/lots;
      r.broker={broker:m.account,imported:true,fill:avg("fill"),exitAverage:avg("exit"),lots,recordedAt:Date.now()};
      if(m.usd && items.every(v=>v.fee!==null))r.broker.fee=items.reduce((n,v)=>n+v.fee,0)/(lots*m.contract);
      added++;
    }
    return added;
  }
  root.XauBroker={parse,preview,apply};
  if(typeof module!=="undefined" && module.exports)module.exports=root.XauBroker;
})(globalThis);
