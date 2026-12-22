(function(root){
  "use strict";
  const header="BarUTCms;AlertUTCms;ExpiryUTCms;Side;Bid;Ask;Spread;Entry;SL;TP1;TP2;Pattern;SMC;HistoricalWins;HistoricalRate";
  function readSignal(text){
    const [meta,columns,line,...extra]=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
    const [format,scope]=meta.split(";");
    if(format!=="XAU_PRO_SIGNAL_V1" || !/^\d+-[\dA-F]+-[\dA-F]+$/.test(scope) || columns!==header || extra.length)
      throw Error("Tệp cảnh báo sai định dạng.");
    const f=(line||"").split(";");
    const [bar,at,expiresAt]=f.slice(0,3).map(Number);
    const [bid,ask,spread,entry,sl,tp1,tp2]=f.slice(4,11).map(Number);
    const buy=f[3]==="BUY_STOP";
    if(f.length!==15 || (!buy && f[3]!=="SELL_STOP") ||
       ![bar,at,expiresAt,bid,ask,spread,entry,sl,tp1,tp2].every(Number.isFinite) ||
       !(bar>0 && at>=bar && expiresAt>at && bid>0 && ask>=bid && spread>=0 && sl>0 && tp2>0 &&
         (buy?sl<entry && entry<tp1 && tp1<tp2:sl>entry && entry>tp1 && tp1>tp2)))
      throw Error("Dữ liệu cảnh báo không hợp lệ.");
    return {scope,id:scope+"/"+bar,side:buy?"BUY":"SELL",at,entry,sl,tp1,tp2,bid,ask,spread,
      pattern:f[11],smc:f[12],sample:f[13],rate:f[14],legs:[{expiresAt}]};
  }
  function compare(signals,deals,zone,allowLegacy=false){
    if(!signals.length)throw Error("Chọn ít nhất một tệp cảnh báo.");
    const scope=signals[0].scope, distinct=new Map();
    for(const r of signals){
      if(r.scope!==scope)throw Error("Chỉ so sánh một tài khoản, máy chủ và mã mỗi lần.");
      if(distinct.has(r.id) && JSON.stringify(distinct.get(r.id))!==JSON.stringify(r))throw Error("Hai cảnh báo cùng ID có dữ liệu khác nhau.");
      distinct.set(r.id,r);
    }
    const rows=Array.from(distinct.values(),r=>({...r})).sort((a,b)=>a.at-b.at);
    const db={rows},errors=[];
    if(deals){
      const lines=deals.replace(/^\uFEFF/,"").split(/\r?\n/);
      if(!lines[0].startsWith("XAU_PRO_MT5_V1;"))throw Error("Chọn CSV của script XauProExport.");
      const tag=lines[1]?.startsWith("XAU_PRO_SCOPE;")?lines[1].slice(14):null;
      if(tag!==null && tag!==scope)throw Error("File khớp thuộc tài khoản, máy chủ hoặc mã khác.");
      if(tag===null && !allowLegacy)throw Error("File cũ thiếu mã tài khoản. Xác nhận nguồn hoặc xuất lại bằng script mới.");
      const preview=root.XauBroker.preview(db,deals,{account:scope,zone,contract:0,usd:false});
      root.XauBroker.apply(db,preview.matches);
      errors.push(...preview.errors);
    }
    return {rows,errors};
  }
  root.XauSignalReport={readSignal,compare};
  if(typeof module!=="undefined")module.exports=root.XauSignalReport;
})(globalThis);
