"""Render offline fixtures in local Chrome. No profile, user keys, or external connections."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os, re, subprocess

root = Path(__file__).resolve().parents[1]
out = root / "dist"
chrome = os.environ.get("CHROME_PATH", r"C:\Program Files\Google\Chrome\Application\chrome.exe")
out.mkdir(exist_ok=True)
def src(name):
    return (root / name).read_text(encoding="utf8")

setup = """
window.onerror=(m,u,l)=>document.body.dataset.error=m+" line "+l;
Date.now=()=>Date.parse("2026-10-14T13:00:00Z");
Object.defineProperty(navigator,"locks",{value:{request:async(key,options,callback)=>callback({name:key})}});
window.chrome=window.chrome||{};
chrome.storage={local:{get(){return Promise.resolve({})},set(){return Promise.resolve()}}};
chrome.runtime={id:"fixture", onMessage:{addListener(){}},sendMessage(msg,cb){cb?.({ok:false,error:"offline"})}};
window.fetch=()=>Promise.reject(new Error("offline"));
window.WebSocket=class { static OPEN=1; close(){} };
const now=Date.now();
"""
fixture = src("tools/regression.mjs")
setup += fixture[fixture.index("function candles"):fixture.index("const result = Engine")]
setup += """
const input = Object.fromEntries(Object.entries(XauMarket.periods).map(([tf,ms])=>[tf,candles(ms)]));
input["5m"]=args.ltfCandles;
const expect=(ok,msg)=>{if(!ok)throw Error(msg)};
"""
hud = """
  state.soundEnabled=false;
  state.autoLogJournal=false;
  root.style.display="block";
  for(const [tf,bars] of Object.entries(input)) state.wsCandlesByTf[tf]={candles:bars,receivedAt:now};
  onRealTimeTick(4001);
  state.lastWsTickAt=now;
  root.querySelector("#xau-age").textContent="WS · 0s";
  renderAnalysis(XauEngine.analyzeMarket({...args,feedSource:"⚡ LIVE TV",h4Source:"⚡ LIVE TV",newsInfo:{isDanger:false,badge:"Lịch tin USD"}}));
  expect(root.querySelectorAll("[data-frame]").length===6,"HUD rows");
  expect(root.querySelector("#xau-tp1-rr").textContent==="1:1","HUD TP");
  const sell={side:"SELL",signal:"SELL_LIMIT",tf:"5m",entry:4010,sl:4015,tp1:4005,tp2:4000,expiresAt:now+60000};
  expect(XauMarket.usable(sell,4001,now) && !recordLimitPlan(sell),"HUD SELL LIMIT watch only");
  document.body.dataset.pass="hud";
"""
mobile = r"""
  cfg.sound=cfg.autolog=false;
  state.ws={readyState:1};
  renderTfs();fillSettings();renderJournal();bindEvents();
  Object.assign(frames,input);
  state.h1=frames["1h"];state.h4=frames["4h"];state.ltf=frames["5m"];
  state.offsetSource="Swissquote";state.offsetGoodAt=state.offsetAt=now;
  onTick(4001);
  analyze(true);
  expect($("tp1-rr").textContent==="1:1","Mobile TP");
  expect($("mx-board").querySelectorAll("[data-frame]").length===6,"Mobile rows");
  for (const tf of ["1m","30m","4h","1h","15m","5m"]) {
    $("mx-board").querySelector('[data-frame="'+tf+'"]').click();
    expect(state.result?.frame.tf===tf,"switch "+tf);
  }
  state.lastTickAt=now-11000;analyze(true);
  expect(!state.result && $("v-analysis").classList.contains("syncing"),"stale");
  onTick(4001);analyze(true);renderHealth();
  expect(state.result?.frame.tf==="5m","reconnect");
  expect(document.querySelector("main").scrollWidth<=document.querySelector("main").clientWidth+1,"width");
  $("toast").hidden=true;
  const sell={side:"SELL",signal:"SELL_LIMIT",tf:"5m",entry:4010,sl:4015,tp1:4005,tp2:4000,expiresAt:now+60000};
  expect(XauMarket.usable(sell,4001,now) && !recordLimit(sell),"mobile SELL LIMIT watch only");
  cfg.autolog=true;
  const trade=state.result;
  expect(window.__xauMt5Levels().includes("TP2 "),"MT5 actionable plan");
  state.lastTickAt=now-11000;
  expect(window.__xauMt5Levels()==="","MT5 stale plan withheld");
  state.lastTickAt=now;
  recordTrade(trade,false);
  const verifyDemo=()=>{
    const panel=$("study-demo");
    if(!panel.querySelector("select").options.length){setTimeout(verifyDemo,5);return;}
    expect(panel.querySelector("[data-count]").textContent.startsWith("1/100"),"demo count");
    for(const [k,v] of Object.entries({broker:"Demo",bid:4000,ask:4000.4,fill:4002,exit1:4008,exit2:4002,fee:0.1})){
      panel.querySelector('[name="'+k+'"]').value=v;
    }
    if(!window.testImport)panel.querySelector("button").click();
    if(!window.testImport)expect(panel.querySelector("[data-detail]").textContent.includes("R thực sau commission"),"broker record");
    if(!window.testImport)expect(panel.querySelector("[data-broker-summary]").textContent.includes("1/1 tín hiệu"),"broker summary includes completed manual entry");
    const fileInput=panel.querySelector('input[type="file"]'), entry=trade.setup.entry;
    const file=new File([["Ticket,Open Time,Type,Lots,Symbol,Open Price,Close Price",
      ["123",new Date(now).toISOString(),trade.signal.split("_")[0],0.1,"XAUUSD",entry,entry+1].join(",")].join("\n")],"broker.csv");
    const side=trade.signal.split("_")[0];
    const mt5=["XAU_PRO_MT5_V1;USD;50","Deal;Position ID;Time;Type;Direction;Volume;Symbol;Price;Commission",
      ["11","123",new Date(now).toISOString(),side,"in",0.1,"XAUUSD",entry,-0.2].join(";"),
      ["12","123",new Date(now+60000).toISOString(),side==="BUY"?"SELL":"BUY","out",0.1,"XAUUSD",entry+1,-0.2].join(";")].join("\n");
    const dt=new DataTransfer();dt.items.add(window.testImport?new File([mt5],"mt5.csv"):file);fileInput.files=dt.files;
    panel.querySelector("[data-zone]").value="+00:00";
    panel.querySelector("[data-account]").value="Demo";
    panel.querySelector("[data-preview]").onclick().then(async()=>{
      if(window.testImport){
        expect(panel.querySelector("[data-list] input:checked"),"preview matches ticket "+panel.querySelector("[data-status]").textContent+" "+panel.querySelector("[data-list]").textContent);
        await panel.querySelector("[data-import]").onclick();
        expect(panel.querySelector("[data-detail]").textContent.includes("Ticket 123"),"saved broker ticket");
        expect(panel.querySelector("[data-broker-summary]").textContent.includes("1/1 tín hiệu"),"MT5 commission included");
        document.body.dataset.pass="import";
        return;
      }
      expect(panel.querySelector("[data-list]").textContent.includes("nhập tay"),"preserve manual entry on file import");
      document.body.dataset.pass="phone";
    }).catch(e=>document.body.dataset.error=String(e));
  };
  verifyDemo();
"""
with TemporaryDirectory() as tmp:
    d = Path(tmp)
    for name in ["shared.js","pa.js","engine.js","market.js","broker.js","demo.js","forecast.js","gemini.js","zalo.js"]:
        (d/name).write_text(src(name),encoding="utf8")
    for kind, width in [("phone",390),("import",390),("hud",540),("btc",390)]:
        if kind == "btc":
            page = src("mobile/btc.html").split('<script src="btc.js">')[0]
            client = """
const slot=Math.floor(now/300000)*300;
const bars=Array.from({length:22},(_,i)=>[slot-i*300,95,105,99,101]);
bars[0]=[slot,109,111,110,110]; bars[1]=[slot-300,100,111,101,110];
window.fetch=async url=>({ok:true,json:async()=>url.includes("candles") ? bars :
  {bid:110,ask:110.05,time:new Date(now).toISOString()}});
""" + src("mobile/btc.js") + """
setTimeout(()=>{
  expect(document.querySelector("#status").textContent==="BUY LIMIT","BTC signal");
  expect(window.__xauMt5Levels().includes("BTCUSD M5 BUY LIMIT") && window.__xauMt5Levels().includes("TP2 115.00"),"BTC copy");
  Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
  window.dispatchEvent(new Event("offline"));
  expect(!window.__xauMt5Levels() && document.querySelector("#copy").disabled && document.querySelector("#entry").textContent==="—","BTC offline");
  Object.defineProperty(navigator,"onLine",{configurable:true,value:true});
  window.dispatchEvent(new Event("online"));
  setTimeout(()=>{
  expect(window.__xauMt5Levels().includes("BTCUSD M5 BUY LIMIT"),"BTC reconnect");
  Date.now=()=>now+16000;
  expect(window.__xauMt5Levels()==="","BTC expired MT5");
  Date.now=()=>now;
  document.querySelector("#frame").value="60";
  document.querySelector("#frame").onchange();
  expect(window.__xauMt5Levels()==="" && document.querySelector("#copy").disabled,"BTC stale frame");
  expect(document.querySelector("#gold").getAttribute("href")==="index.html","BTC return");
  document.body.dataset.pass="btc";
  },10);
},10);
"""
        elif kind in ("phone","import"):
            page = src("mobile/index.html").split('<script src="lib/config.local.js"')[0].replace('src="lib/', 'src="')
            page = page.replace("</style>", "html,body{width:390px;max-width:390px}</style>")
            client = src("mobile/app.js").replace("  start();", ("window.testImport=true;" if kind=="import" else "")+mobile)
        else:
            page = '<!DOCTYPE html><html><head><meta charset=utf-8><style>body{background:#080c12}'+src("styles.css")+'</style></head><body>'
            page += ''.join('<script src="'+s+'.js"></script>' for s in ["shared","pa","engine","market","broker","demo","forecast","gemini","zalo"])
            client = src("content.js").replace("  if (isChartPath()) {\n    const initialDomPrice",hud+"\n  if (isChartPath()) {\n    const initialDomPrice")
        prelude = 'const now=1800000000500; Date.now=()=>now; const expect=(ok,msg)=>{if(!ok)throw Error(msg)};' if kind=="btc" else setup
        page += '<script>'+prelude+'</script><script>'+client+'</script></body></html>'
        (d/"index.html").write_text(page,encoding="utf8")
        args = [chrome,"--headless","--disable-background-networking","--disable-sync","--disable-extensions","--no-first-run",
                "--disable-gpu","--user-data-dir="+str(d/("profile-"+kind)),"--window-size="+str(width)+",940","--hide-scrollbars",
                "--virtual-time-budget=120","--dump-dom",*(() if kind=="btc" else ["--screenshot="+str(out/(kind+"-preview.png"))]),(d/"index.html").as_uri()]
        run = subprocess.run(args, capture_output=True,timeout=30)
        body = re.search(r"<body[^>]*>",run.stdout.decode("utf8","replace"))
        print(body.group() if body else run.stderr.decode("utf8","replace")[-800:])
        if body and 'data-pass=' not in body.group():
            status = re.search(r'<p data-count[^>]*>(.*?)</p>',run.stdout.decode('utf8','replace'))
            print(status.group() if status else 'no study panel')
        assert body and "data-error" not in body.group() and 'data-pass="'+kind+'"' in body.group()
