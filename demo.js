/* Forward journal. The two copies share their entry and never place orders. */
(function (root) {
  "use strict";
  const S = root.XauShared;
  const targets = [0.75, 1];
  const key = "xau_forward_m5_100_v1";
  function capture(db, trade, bar, feed, quote, settings) {
    if (!["M5","5M"].includes(trade.tf) || !["PA_V3.9.3","PA_SMC_V3.9.8"].includes(trade.autoStrategy) ||
        !Number.isFinite(bar) || !feed) return false;
    const signature = JSON.stringify([feed, ...settings]);
    if (db.version !== "3.9.3") {
      db.start393 = db.rows.length;
      db.signature = null;
      db.version = "3.9.3";
    }
    if (db.rows.length - db.start393 >= 100) return false;
    if (db.signature && db.signature !== signature) return false;
    const id = [feed, bar, trade.signal].join("/");
    if (db.rows.some(r => r.id === id)) return false;
    db.signature = signature;
    const risk = Math.abs(trade.entry - trade.sl);
    const legs = targets.map(r => ({...trade, tp1: +(trade.entry + (trade.side === "BUY" ? 1 : -1)*risk*r).toFixed(2)}));
    const observed = quote && quote.bid > 0 && quote.ask >= quote.bid && Number.isFinite(quote.ask) &&
      Math.abs(trade.createdAt - quote.at) <= 20000 ? {...quote, spread: quote.ask - quote.bid} : null;
    db.rows.push({id, at: trade.createdAt, feed, side: trade.side, entry: trade.entry, sl: trade.sl,
      price: trade.createdPrice, cost: trade.costUsd, observed, legs, lastSeen: trade.createdAt});
    return true;
  }
  function step(db, feed, hi, lo, now, close) {
    let changed = false;
    for (const row of db.rows) {
      if (row.feed !== feed || row.legs.every(S.isFinal) || now < row.lastSeen) continue;
      if (now - row.lastSeen > 15000 && !row.gap) { row.gap = true; changed = true; }
      row.lastSeen = now;
      for (const t of row.legs) {
        if (S.stepTrade(t,{hi,lo,now,close})) changed = true;
      }
    }
    return changed;
  }
  function stats(rows, leg) {
    const done = rows.filter(r => !r.gap && r.legs.every(t => S.isFinal(t) && t.status !== "CANCELLED"))
      .sort((a,b) => a.legs[leg].closedAt - b.legs[leg].closedAt);
    let equity = 0, peak = 0, dd = 0, wins = 0;
    for (const r of done) {
      const t = r.legs[leg];
      equity += t.rMultiple - r.cost / Math.abs(t.entry - t.sl);
      if (t.hitTp1) wins++;
      peak = Math.max(peak,equity); dd = Math.max(dd,peak-equity);
    }
    return {n:done.length,wins,avg:done.length ? equity/done.length : null,dd};
  }
  function brokerResult(row) {
    const b = row.broker;
    const exit = b?.exitAverage ?? (b?.exit1 > 0 && b?.exit2 > 0 ? (b.exit1+b.exit2)/2 : null);
    const risk = Math.abs(row.entry-row.sl);
    if (!(b?.fill > 0 && exit > 0 && risk > 0 && Number.isFinite(b.fee) && b.fee >= 0)) return null;
    const value = ((row.side === "BUY" ? 1 : -1)*(exit-b.fill)-b.fee)/risk;
    return Number.isFinite(value) ? value : null;
  }
  function mount(host, {read, write, feed, settings, eligible}) {
    host.innerHTML = '<details open><summary>Demo M5 · 100 tín hiệu mới</summary><p data-count></p><p data-stats></p><details><summary>Đối chiếu với broker</summary><label>Tín hiệu <select></select></label><p data-detail></p><div data-fields></div><button type="button">Lưu đối chiếu</button><p data-msg></p></details></details>';
    const get = s => host.querySelector(s), select = get("select");
    const brokerSummary = document.createElement("p");
    brokerSummary.dataset.brokerSummary = "";
    get("[data-stats]").after(brokerSummary);
    const table=document.createElement("table");
    table.style.cssText="width:100%;text-align:left;font-variant-numeric:tabular-nums";
    table.innerHTML="<caption>Đối chiếu trên cùng tín hiệu · TP1 1R</caption><tbody></tbody>";
    brokerSummary.after(table);
    const cells=["Đủ dữ liệu / đã ghi","Mô phỏng sau phí · TB","Khớp thực sau commission · TB","Chênh thực − mô phỏng · TB","Lệch giá vào BUY · TB","Lệch giá vào SELL · TB"].map(label=>{
      const tr=table.tBodies[0].insertRow(), th=document.createElement("th");
      th.scope="row";th.textContent=label;tr.append(th);return tr.insertCell();
    });
    table.title="Độ lệch giá vào dương là khớp bất lợi. Mỗi tín hiệu tính một lần.";
    const fields = [["broker","Tên broker"],["bid","Bid lúc báo tín hiệu"],["ask","Ask lúc báo tín hiệu"],["fill","Giá khớp vào thực tế"],["exit1","Giá thoát thực tế nửa đầu"],["exit2","Giá thoát thực tế nửa sau"],["fee","Commission khứ hồi thực tế (USD/oz)"]];
    for (const [name,label] of fields) {
      const el = document.createElement("label"), input = document.createElement("input");
      el.style.display = "block"; el.textContent = label + " "; input.name = name;
      if(name !== "broker"){input.type="number";input.step="any";input.min="0";}
      el.append(input); get("[data-fields]").append(el);
    }
    let db = {rows:[]}, writer = false, saving = Promise.resolve(), lastSave = 0, count = -1;
    function save() {
      const snapshot = JSON.parse(JSON.stringify(db));
      return saving = saving.then(() => write(snapshot)).then(()=>true).catch(() => {get("[data-msg]").textContent="Không lưu được nhật ký trên thiết bị.";});
    }
    function detail(loadFields = true) {
      const row = db.rows[Number(select.value)];
      if (loadFields) for (const [k] of fields) get('[name="'+k+'"]').value = row?.broker?.[k] ?? "";
      if (!row) return;
      const q = row.observed, b = row.broker;
      get("button").disabled = Boolean(b?.imported);
      const exit = b?.exitAverage ?? (b?.exit1 && b.exit2 ? (b.exit1+b.exit2)/2 : null);
      get("[data-detail]").textContent = row.side + " · Entry " + row.entry + " · Giá tín hiệu " + row.price +
        " · " + (q ? q.source + " (" + new Date(q.at).toLocaleTimeString("vi-VN") + ") " + q.bid + " / " + q.ask + " · spread " + q.spread.toFixed(2) : "Nguồn chưa có đủ bid/ask mới") +
        (b?.ask && b.bid ? " · Spread broker " + (b.ask-b.bid).toFixed(2) : "") +
        (b?.fill ? " · Khớp lệch so với entry " + ((b.fill-row.entry)*(row.side==="BUY"?1:-1)).toFixed(2) + " USD/oz" : "") +
        (b?.imported ? " · Ticket " + row.imports.map(v=>v.id).join(", ") + " · " + b.lots + " lot · Giá thoát TB " + exit.toFixed(2) : "") +
        (brokerResult(row) !== null
         ? " · R thực sau commission " + brokerResult(row).toFixed(3)
         : "") + " · Trạng thái mô phỏng " + row.legs.map(t=>t.status).join(" / ");
    }
    function paint() {
      const active = db.version === "3.9.3" ? db.rows.slice(db.start393) : [];
      const n = active.length;
      const paired=compareFills(active);
      const mean=(sum,count,unit,digits)=>count?(sum/count).toFixed(digits)+unit:"—";
      const slip=side=>mean(paired[side].sum,paired[side].n," USD/oz",2)+" ("+paired[side].n+")";
      [paired.n+"/"+n,mean(paired.sim,paired.n,"R",3),mean(paired.real,paired.n,"R",3),
        mean(paired.real-paired.sim,paired.n,"R",3),slip("BUY"),slip("SELL")].forEach((v,i)=>cells[i].textContent=v);
      const results = active.map(brokerResult).filter(r => r !== null);
      brokerSummary.textContent = "Khớp thực broker · đủ giá và commission " + results.length + "/" + n + " tín hiệu";
      if (results.length) {
        const wins = results.filter(r => r > 0).length;
        const mean = results.reduce((sum,r)=>sum+r,0)/results.length;
        brokerSummary.textContent += " · có lãi " + wins + "/" + results.length + " · TB " + mean.toFixed(3) + "R";
      }
      const paused = db.version === "3.9.3" && db.signature && db.signature !== JSON.stringify([feed(),...settings()]);
      get("[data-count]").textContent = n+"/100 · "+(n===100?"Đủ mẫu":!writer?"Đang đọc":!eligible() || paused?"Tạm ngừng ghi mới · dùng M5 và cấu hình ban đầu":"Đang chờ tín hiệu tự ghi M5") +
        " · Thiếu tick " + active.filter(r=>r.gap).length + " · Hủy " + active.filter(r=>r.legs.some(t=>t.status==="CANCELLED")).length;
      get("[data-stats]").textContent = targets.map((r,i)=>{
        const s=stats(active,i);
        return r+"R · TP1 "+s.wins+"/"+s.n+(s.n?" ("+(100*s.wins/s.n).toFixed(1)+"%) · TB "+s.avg.toFixed(3)+"R · sụt "+s.dd.toFixed(2)+"R":"");
      }).join(" | ");
      if (count !== db.rows.length) {
        const old = select.value;select.replaceChildren();
        db.rows.forEach((r,i)=>select.add(new Option((i+1)+" · "+new Date(r.at).toLocaleString("vi-VN")+" · "+r.side,String(i))));
        if (old) select.value=old;
        count=db.rows.length;detail(!old);
      } else { detail(false); }
    }
    select.onchange=()=>detail(true);
    get("button").onclick=()=>{
      const row=db.rows[Number(select.value)], b={};
      if(!writer || !row || row.broker?.imported){get("[data-msg]").textContent="Chọn tín hiệu trong tab đang ghi demo.";return;}
      for(const [k] of fields){
        const input=get('[name="'+k+'"]');
        if(input.validity?.badInput){get("[data-msg]").textContent="Kiểm tra số đã nhập.";return;}
        if(!input.value.trim())continue;
        b[k]=k==="broker"?input.value.trim():input.valueAsNumber;
        if(k!=="broker" && (!Number.isFinite(b[k]) || (k==="fee"?b[k]<0:b[k]<=0))){get("[data-msg]").textContent="Kiểm tra số đã nhập.";return;}
      }
      if((b.bid==null)!==(b.ask==null) || b.ask<b.bid){get("[data-msg]").textContent="Nhập đủ bid và ask, ask ≥ bid.";return;}
      row.broker={...b,recordedAt:Date.now()};save();detail();paint();get("[data-msg]").textContent="Đã ghi số liệu broker nhập tay.";
    };
    const importer = document.createElement("details");
    importer.innerHTML = '<summary>Nhập lịch sử broker từ file</summary><p>Chọn file vị thế đã đóng (CSV, TSV hoặc HTML). Giờ trên file cần trùng múi giờ máy chủ broker.</p><label>File lịch sử <input type="file"></label><label>Tài khoản demo <input data-account placeholder="Tên dùng cho các lần nhập"></label><label>Múi giờ broker <input data-zone placeholder="+02:00"></label><label>Oz mỗi lot <input data-contract type="number" value="100" min="0" step="any"></label><label><input data-usd type="checkbox"> Commission trong file tính bằng USD</label><button type="button" data-preview>Xem trước</button><div data-list></div><button type="button" data-import disabled>Nhập giao dịch đã chọn</button><p role="status" data-status></p>';
    get("details").append(importer);
    const mt5Help=document.createElement("details");
    mt5Help.innerHTML="<summary>Lấy file từ MetaTrader 5</summary><p>Trên MT5 máy tính, chạy script XauProExport trên biểu đồ vàng. Chép CSV từ MQL5/Files sang thiết bị này, chọn file và nhập múi giờ máy chủ broker. App đọc đơn vị lot và tiền tệ từ file. Script và hướng dẫn nằm trong bộ cài 3.9.8.</p>";
    importer.querySelector("p").after(mt5Help);
    for (const label of importer.querySelectorAll("label")) label.style.display="block";
    const list=get("[data-list]"), status=get("[data-status]"), commit=get("[data-import]");
    let pendingMatches=[], revision=0, previewState="";
    function resetImport() {
      revision++; pendingMatches=[]; list.replaceChildren(); commit.disabled=true; status.textContent="";
    }
    importer.oninput=e=>{if(!list.contains(e.target))resetImport();};
    get("[data-preview]").onclick=async()=>{
      resetImport();
      const current=revision;
      try {
        const file=get('[type="file"]').files[0];
        if(!file || file.size>8*1024*1024)throw Error("Chọn một file lịch sử tối đa 8 MB.");
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(current!==revision)return;
        const encoding=bytes[0]===255 && bytes[1]===254?"utf-16le":bytes[0]===254 && bytes[1]===255?"utf-16be":"utf-8";
        const {matches,errors,mt5}=root.XauBroker.preview(db,new TextDecoder(encoding).decode(bytes),{
          account:get("[data-account]").value.trim(), zone:get("[data-zone]").value.trim(),
          contract:get("[data-contract]").valueAsNumber, usd:get("[data-usd]").checked
        });
        pendingMatches=matches;
        previewState=JSON.stringify(db.rows.map(r=>[r.id,r.imports?.length,r.broker?.recordedAt]));
        for(const [i,m] of matches.entries()){
          const label=document.createElement("label"), box=document.createElement("input");
          box.type="checkbox";box.checked=true;box.value=String(i);label.style.display="block";
          const signal=db.rows.find(r=>r.id===m.rowId);
          label.append(box," "+m.id+" · "+m.lots+" lot · khớp "+m.fill.toFixed(2)+" → "+m.side+" "+signal.entry+" · "+new Date(signal.at).toLocaleString("vi-VN"));
          list.append(label);
        }
        for(const reason of errors.slice(0,100)){const p=document.createElement("p");p.textContent=reason;list.append(p);}
        status.textContent=matches.length+" giao dịch ghép được · "+errors.length+" mục bỏ qua"+(errors.length>100?" (hiện 100 mục đầu)":"");
        if(mt5)status.textContent+=" · MT5 "+mt5.contract+" oz/lot · "+mt5.currency+(mt5.currency==="USD"?"":" · chưa quy đổi commission sang USD");
        commit.disabled=!matches.length;
      } catch(e){status.textContent=e.message;}
    };
    commit.onclick=async()=>{
      if(!writer || !eligible()){status.textContent="Mở nhật ký trên tab M5 đang ghi để nhập.";return;}
      const chosen=Array.from(list.querySelectorAll("input:checked"),el=>pendingMatches[Number(el.value)]);
      if(!chosen.length){status.textContent="Chọn ít nhất một giao dịch.";return;}
      const snapshot=JSON.stringify(db.rows.map(r=>[r.id,r.imports?.length,r.broker?.recordedAt]));
      if(snapshot!==previewState){resetImport();status.textContent="Nhật ký đã thay đổi. Hãy xem trước lại.";return;}
      const added=root.XauBroker.apply(db,chosen);
      resetImport(); detail();paint();
      if(await save())status.textContent="Đã nhập "+added+" giao dịch vào nhật ký demo.";
      else {
        status.textContent="Thiết bị chưa lưu được nhật ký. ";
        const retry=document.createElement("button");
        retry.type="button";retry.textContent="Thử lưu lại";
        retry.onclick=async()=>{if(writer && await save())status.textContent="Đã lưu nhật ký demo.";};
        status.append(retry);
      }
    };
    async function restore(){const saved=await read();db=Array.isArray(saved?.rows)?saved:{rows:[]};count=-1;paint();}
    // Only one instance may change the cohort on an origin. Other tabs can inspect it.
    let requesting=false, pending=null;
    async function acquire() {
      if(requesting || writer || !eligible())return;
      requesting=true;
      const own=async lock=>{
        if(!lock || !eligible())return;
        await restore();
        writer=true;
        if (pending && capture(db,...pending.signal)) {
          for (const tick of pending.ticks) step(db,...tick);
          save();
        }
        pending=null;paint();
        // The lock stays with the M5 chart until it is closed or changes configuration.
        await new Promise(resolve=>{
          const timer=setInterval(()=>{if(!eligible()){clearInterval(timer);resolve();}},1000);
        });
        await saving;writer=false;
      };
      try {
        if(navigator.locks) await navigator.locks.request(key,{ifAvailable:true},own);
        else await own(true);
      } catch (_) { get("[data-msg]").textContent="Không mở được nhật ký."; }
      finally { requesting=false;pending=null; }
    }
    restore().then(acquire).catch(()=>{get("[data-msg]").textContent="Không đọc được nhật ký.";});
    setInterval(()=>{
      if(writer)paint();
      else if(!requesting && !host.contains(document.activeElement))restore().then(acquire).catch(()=>{});
    },2000);
    return {
      add(t,bar,quote){
        if (!eligible() || !["PA_V3.9.3","PA_SMC_V3.9.8"].includes(t.autoStrategy)) return;
        const signal=[{...t},bar,feed(),quote,settings()];
        if(!writer){pending={signal,ticks:[]};acquire();return;}
        if(capture(db,...signal)){save();paint();}
      },
      tick(hi,lo,now,close){
        if(!writer && pending && pending.ticks.length<1000)pending.ticks.push([feed(),hi,lo,now,close]);
        if(!writer || !db.rows.length)return;
        const changed=step(db,feed(),hi,lo,now,close);
        if(changed || (now-lastSave>5000 && db.rows.some(r=>r.legs.some(t=>!S.isFinal(t))))){lastSave=now;save();if(changed)paint();}
      }
    };
  }
  function compareFills(rows){
    const result={n:0,sim:0,real:0,BUY:{sum:0,n:0},SELL:{sum:0,n:0}};
    for(const row of rows){
      const t=row.legs?.[1], real=brokerResult(row);
      if(real===null || row.gap || !t || t.gapUnverified || !["TP2","TP1_BE","SL"].includes(t.status) ||
         !["BUY","SELL"].includes(row.side) || !Number.isFinite(row.cost) || row.cost<0)continue;
      // Express both returns in units of the original signal risk, including a simulated gap fill.
      const sim=(t.rMultiple*Math.abs(t.entry-t.sl)-row.cost)/Math.abs(row.entry-row.sl);
      if(!Number.isFinite(sim) || !Number.isFinite(t.rMultiple) || t.entry===t.sl)continue;
      result.n++;result.sim+=sim;result.real+=real;
      const side=result[row.side];
      side.n++;side.sum+=(row.broker.fill-row.entry)*(row.side==="BUY"?1:-1);
    }
    return result;
  }
  root.XauDemo={capture,step,stats,brokerResult,compareFills,mount,key};
  if(typeof module!=="undefined" && module.exports)module.exports=root.XauDemo;
})(globalThis);
