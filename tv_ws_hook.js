/*
 * Runs in the page's MAIN world at document_start on TradingView.
 *  1. Wraps the page's own WebSocket to read the chart's candles and live quotes.
 *  2. Opens one auxiliary TradingView data connection for the timeframes the chart
 *     itself is not showing (always H4 context + the HUD timeframe when the chart is
 *     on another TF), so the analysis never has to fall back to the PAXG proxy.
 * Everything is forwarded to the content script with window.postMessage.
 */
(() => {
  if (window.__XAU_PRO_WS_HOOKED__) return;
  window.__XAU_PRO_WS_HOOKED__ = true;

  const OrigWebSocket = window.WebSocket;
  const MAX_BARS_KEPT = 400;
  const MAX_BARS_EMIT = 300;
  const AUX_BAR_COUNT = 300;

  const RES_MAP = {
    "1": "1m",
    "5": "5m",
    "15": "15m",
    "30": "30m",
    "60": "1h",
    "240": "4h",
    "1D": "1d",
    "D": "1d",
    "1W": "1w",
    "W": "1w"
  };
  const TF_TO_RES = { "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60", "4h": "240" };

  function post(msg) {
    window.postMessage({ source: "XAU_TV_WS_HOOK", ...msg }, "*");
  }

  function normalizeRes(raw) {
    const s = String(raw || "").trim().toUpperCase();
    return RES_MAP[s] || RES_MAP[String(raw || "").trim()] || null;
  }

  function extractSymbolString(spec) {
    const raw = String(spec || "");
    if (!raw.startsWith("=")) return raw;
    try {
      const parsed = JSON.parse(raw.slice(1));
      if (typeof parsed?.symbol === "string") return parsed.symbol;
      if (typeof parsed?.symbol?.symbol === "string") return parsed.symbol.symbol;
      if (typeof parsed?.inputs?.symbol === "string") return parsed.inputs.symbol;
      return JSON.stringify(parsed);
    } catch (_) {
      return raw;
    }
  }

  function isGoldSymbolText(txt) {
    const u = String(txt || "").toUpperCase();
    return u.includes("XAU") || u.includes("GOLD");
  }

  // Gold quoted in USD only: rejects crosses like XAUEUR / XAUJPY / XAUAUD
  function isGoldUsdSymbolText(txt) {
    const u = String(txt || "").toUpperCase();
    return isGoldSymbolText(u) && !/XAU(?!USD)/.test(u);
  }

  // Splits a socket.io-style TradingView packet into its payload strings
  function splitTVPayloads(raw) {
    if (typeof raw !== "string") return [];
    const out = [];
    let idx = 0;
    while (idx < raw.length) {
      if (!raw.startsWith("~m~", idx)) break;
      const next = raw.indexOf("~m~", idx + 3);
      if (next === -1) break;
      const len = parseInt(raw.slice(idx + 3, next), 10);
      const start = next + 3;
      if (Number.isNaN(len) || len < 0) break;
      out.push(raw.slice(start, start + len));
      idx = start + len;
    }
    return out;
  }

  function parseTVFrames(raw) {
    const out = [];
    for (const payload of splitTVPayloads(raw)) {
      if (!payload.startsWith("{")) continue;
      try {
        out.push(JSON.parse(payload));
      } catch (_) {}
    }
    return out;
  }

  function encodeTVFrame(obj) {
    const payload = typeof obj === "string" ? obj : JSON.stringify(obj);
    return `~m~${payload.length}~m~${payload}`;
  }

  // ==================== LIVE TICKS ====================
  // Posts are throttled (~11/s) but the highest/lowest price seen in between is
  // forwarded too, so a fast wick through SL/TP is never lost by the throttle.
  const tick = { lastPost: 0, hi: null, lo: null, last: null, symbol: "", timer: null };

  function flushTick() {
    if (tick.timer) {
      clearTimeout(tick.timer);
      tick.timer = null;
    }
    if (tick.last === null) return;
    tick.lastPost = Date.now();
    post({ type: "TV_TICK", symbol: tick.symbol, price: tick.last, hi: tick.hi, lo: tick.lo, ts: tick.lastPost });
    tick.hi = tick.lo = tick.last = null;
  }

  function pushTick(symbol, price) {
    tick.hi = tick.hi === null ? price : Math.max(tick.hi, price);
    tick.lo = tick.lo === null ? price : Math.min(tick.lo, price);
    tick.last = price;
    tick.symbol = symbol;
    const wait = 90 - (Date.now() - tick.lastPost);
    if (wait <= 0) flushTick();
    else if (!tick.timer) tick.timer = setTimeout(flushTick, wait);
  }

  // ==================== CANDLE SERIES STORE ====================
  function makeSeriesMeta(symbol, interval, origin) {
    return { symbol, interval, origin, bars: new Map(), lastOpenTime: 0, timer: null };
  }

  // Merge OHLCV rows from timescale_update / du into a series. Returns flags.
  function ingestBars(meta, rows) {
    let updated = false;
    let newBarOpened = false;
    for (const row of rows) {
      const v = row?.v;
      if (!Array.isArray(v) || v.length < 5) continue;
      const [tSec, open, high, low, close, volume = 0] = v;
      if (typeof tSec !== "number" || tSec < 1000000000) continue;
      if (typeof close !== "number" || close < 1000 || close > 20000) continue;
      if (high < low) continue;

      const timeMs = Math.round(tSec * 1000);
      if (meta.lastOpenTime > 0 && timeMs > meta.lastOpenTime) newBarOpened = true;
      if (timeMs > meta.lastOpenTime) meta.lastOpenTime = timeMs;

      meta.bars.set(timeMs, {
        time: timeMs,
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume || 0)
      });
      updated = true;
    }

    if (updated && meta.bars.size > MAX_BARS_KEPT + 40) {
      const keys = Array.from(meta.bars.keys()).sort((a, b) => a - b);
      for (let i = 0; i < keys.length - MAX_BARS_KEPT; i++) meta.bars.delete(keys[i]);
    }

    // Older TradingView sessions may not announce the resolution: infer it from bar spacing
    if (updated && !meta.interval && meta.bars.size >= 4) {
      const times = Array.from(meta.bars.keys()).sort((a, b) => a - b).slice(-12);
      const diffs = [];
      for (let i = 1; i < times.length; i++) {
        const d = times[i] - times[i - 1];
        if (d > 0) diffs.push(d);
      }
      if (diffs.length > 0) {
        const minDiffMin = Math.round(Math.min(...diffs) / 60000);
        meta.interval = minDiffMin === 1440 ? "1d" : RES_MAP[String(minDiffMin)] || null;
      }
    }
    return { updated, newBarOpened };
  }

  function scheduleCandleEmit(meta, isBarClose) {
    const emitNow = () => {
      const sorted = Array.from(meta.bars.values())
        .sort((a, b) => a.time - b.time)
        .slice(-MAX_BARS_EMIT);
      if (sorted.length < 25 || !meta.interval) return;
      post({
        type: "TV_CANDLES",
        origin: meta.origin,
        symbol: meta.symbol || "XAUUSD",
        interval: meta.interval,
        isBarClose: Boolean(isBarClose),
        candles: sorted
      });
    };

    if (isBarClose) {
      if (meta.timer) {
        clearTimeout(meta.timer);
        meta.timer = null;
      }
      emitNow();
      return;
    }
    if (!meta.timer) {
      meta.timer = setTimeout(() => {
        meta.timer = null;
        emitNow();
      }, 320);
    }
  }

  // ==================== PAGE WEBSOCKET INTERCEPTOR ====================
  const chartState = { goldSymbol: "", interval: null }; // main chart (sds_1), across sockets

  function attachInterceptor(ws) {
    const symMap = new Map(); // `${cs}:${symId}` -> symbolString
    const seriesMap = new Map(); // `${cs}:${seriesId}` -> series meta
    const chartSymbols = new Map(); // chartSession -> gold symbol of its main series (sds_1)

    const origSend = ws.send.bind(ws);
    ws.send = function (data) {
      try {
        if (typeof data === "string") {
          for (const msg of parseTVFrames(data)) {
            if (msg.m === "resolve_symbol" && Array.isArray(msg.p)) {
              const [cs, symId, spec] = msg.p;
              symMap.set(`${cs}:${symId}`, extractSymbolString(spec));
            } else if ((msg.m === "create_series" || msg.m === "modify_series") && Array.isArray(msg.p)) {
              const [cs, seriesId, , symId, rawRes] = msg.p;
              const prev = seriesMap.get(`${cs}:${seriesId}`);
              if (prev?.timer) clearTimeout(prev.timer);

              const symbol = symMap.get(`${cs}:${symId}`) || "";
              const interval = normalizeRes(rawRes);
              seriesMap.set(`${cs}:${seriesId}`, makeSeriesMeta(symbol, interval, "chart"));

              if (seriesId === "sds_1") {
                if (isGoldSymbolText(symbol)) {
                  chartSymbols.set(cs, symbol);
                  chartState.goldSymbol = symbol;
                  chartState.interval = interval;
                  post({ type: "TV_SERIES_META", symbol, interval });
                  aux.sync();
                } else {
                  chartSymbols.delete(cs);
                }
              }
            }
          }
        }
      } catch (_) {}
      return origSend(data);
    };

    ws.addEventListener("message", (ev) => {
      try {
        if (typeof ev.data !== "string") return;
        for (const msg of parseTVFrames(ev.data)) {
          // 1. Real-time quotes. Only the symbol shown on the chart is accepted, so
          //    watchlist symbols (XAUEUR, TVC:GOLD, other brokers) cannot pollute the price.
          if (msg.m === "qsd" && Array.isArray(msg.p) && msg.p[1]) {
            const q = msg.p[1];
            const quoteSym = extractSymbolString(q.n);
            const isChartQuote =
              chartSymbols.size > 0
                ? Array.from(chartSymbols.values()).includes(quoteSym)
                : isGoldUsdSymbolText(quoteSym);
            if (isChartQuote && Number.isFinite(q.v?.bid) && Number.isFinite(q.v?.ask) && q.v.bid > 0 && q.v.ask >= q.v.bid) {
              post({type:"TV_BBO", symbol:quoteSym, bid:q.v.bid, ask:q.v.ask, at:Date.now()});
            }
            if (isChartQuote && q.v && typeof q.v.lp === "number" && q.v.lp >= 1000 && q.v.lp <= 20000) {
              pushTick(quoteSym, q.v.lp);
            }
          }

          // 2. OHLCV series data
          if ((msg.m === "timescale_update" || msg.m === "du") && Array.isArray(msg.p) && msg.p[1]) {
            const cs = msg.p[0];
            const dataObj = msg.p[1];

            for (const seriesId of Object.keys(dataObj)) {
              if (!seriesId.startsWith("sds_")) continue;
              const block = dataObj[seriesId];
              if (!block || !Array.isArray(block.s) || block.s.length === 0) continue;

              let meta = seriesMap.get(`${cs}:${seriesId}`);
              if (!meta) {
                meta = makeSeriesMeta("", null, "chart");
                seriesMap.set(`${cs}:${seriesId}`, meta);
              }

              const pageIsGold = isGoldSymbolText(document.title);
              if (meta.symbol && !isGoldUsdSymbolText(meta.symbol)) continue;
              if (!meta.symbol && !pageIsGold) continue;

              const { updated, newBarOpened } = ingestBars(meta, block.s);
              if (!updated) continue;

              const latestBar = meta.bars.get(meta.lastOpenTime);
              if (latestBar && seriesId === "sds_1") pushTick(meta.symbol || "XAUUSD", latestBar.close);
              scheduleCandleEmit(meta, newBarOpened);
            }
          }
        }
      } catch (_) {}
    });
  }

  // ==================== AUXILIARY DATA FEED ====================
  // A separate, anonymous TradingView data connection (same protocol the chart uses)
  // that streams only the extra timeframes the analysis needs.
  // Anonymous sessions allow ONE series per chart session, so each TF gets its own session.
  const aux = {
    enabled: false,
    wantLtf: null,
    ws: null,
    series: new Map(), // chartSession -> series meta (+ meta.cs)
    retryDelay: 5000,
    retryTimer: null,
    sessionSeq: 0,

    wantedTfs() {
      const tfs = new Set();
      // Keep the six analysis frames warm on the same auxiliary socket.
      for (const tf of ["4h", "1h", this.wantLtf, "5m", "15m", "30m", "1m"]) {
        if (TF_TO_RES[tf] && tf !== chartState.interval) tfs.add(tf);
      }
      return tfs;
    },

    desiredSymbol() {
      return isGoldUsdSymbolText(chartState.goldSymbol) ? chartState.goldSymbol : "OANDA:XAUUSD";
    },

    send(obj) {
      if (this.ws && this.ws.readyState === OrigWebSocket.OPEN) this.ws.send(encodeTVFrame(obj));
    },

    status(state, detail = "") {
      post({ type: "TV_AUX_STATUS", state, detail, tfs: Array.from(this.series.values()).map((m) => m.interval) });
    },

    connect() {
      if (this.ws) return;
      let ws;
      try {
        ws = new OrigWebSocket("wss://data.tradingview.com/socket.io/websocket?from=chart%2F&type=chart");
      } catch (err) {
        this.status("error", String(err?.message || err));
        this.scheduleReconnect();
        return;
      }
      this.ws = ws;
      this.clearSeries();

      ws.addEventListener("open", () => {
        this.retryDelay = 5000;
        this.send({ m: "set_auth_token", p: ["unauthorized_user_token"] });
        this.status("open");
        this.sync();
      });
      ws.addEventListener("message", (ev) => this.onMessage(ev.data));
      ws.addEventListener("close", () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.clearSeries();
        this.status("closed");
        if (this.enabled) this.scheduleReconnect();
      });
      ws.addEventListener("error", () => {});
    },

    clearSeries() {
      for (const meta of this.series.values()) if (meta.timer) clearTimeout(meta.timer);
      this.series.clear();
    },

    scheduleReconnect() {
      if (this.retryTimer) return;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.enabled) this.connect();
      }, this.retryDelay);
      this.retryDelay = Math.min(120000, this.retryDelay * 2);
    },

    disconnect() {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      const ws = this.ws;
      this.ws = null;
      this.clearSeries();
      if (ws) ws.close();
    },

    // Reconcile the open sessions with what is wanted right now
    sync() {
      if (!this.enabled) return;
      const wanted = this.wantedTfs();
      if (!this.ws) {
        if (wanted.size > 0) this.connect();
        return;
      }
      if (this.ws.readyState !== OrigWebSocket.OPEN) return;

      const symbol = this.desiredSymbol();
      for (const [cs, meta] of this.series) {
        if (!wanted.has(meta.interval) || meta.symbol !== symbol) {
          this.send({ m: "chart_delete_session", p: [cs] });
          if (meta.timer) clearTimeout(meta.timer);
          this.series.delete(cs);
        }
      }
      const have = new Set(Array.from(this.series.values()).map((m) => m.interval));
      for (const tf of wanted) {
        if (have.has(tf)) continue;
        const cs = `cs_xauaux_${++this.sessionSeq}`;
        this.series.set(cs, makeSeriesMeta(symbol, tf, "aux"));
        this.send({ m: "chart_create_session", p: [cs, ""] });
        this.send({ m: "resolve_symbol", p: [cs, "sds_sym_1", "=" + JSON.stringify({ adjustment: "splits", symbol })] });
        this.send({ m: "create_series", p: [cs, "sds_1", "s1", "sds_sym_1", TF_TO_RES[tf], AUX_BAR_COUNT, ""] });
      }
    },

    onMessage(raw) {
      if (typeof raw !== "string") return;
      for (const payload of splitTVPayloads(raw)) {
        if (payload.startsWith("~h~")) {
          // Heartbeat: the server closes the connection unless it is echoed back
          if (this.ws && this.ws.readyState === OrigWebSocket.OPEN) this.ws.send(encodeTVFrame(payload));
          continue;
        }
        if (!payload.startsWith("{")) continue;
        let msg;
        try {
          msg = JSON.parse(payload);
        } catch (_) {
          continue;
        }
        if (!Array.isArray(msg.p)) continue;
        const meta = this.series.get(msg.p[0]);
        if (!meta) continue;

        if (msg.m === "symbol_error" || msg.m === "series_error" || msg.m === "critical_error") {
          this.status("error", `${meta.interval} ${msg.m}: ${JSON.stringify(msg.p.slice(1)).slice(0, 160)}`);
          continue;
        }
        if ((msg.m === "timescale_update" || msg.m === "du") && msg.p[1]) {
          const block = msg.p[1].sds_1;
          if (!block || !Array.isArray(block.s) || block.s.length === 0) continue;
          const { updated, newBarOpened } = ingestBars(meta, block.s);
          if (updated) scheduleCandleEmit(meta, newBarOpened);
        }
      }
    }
  };

  // Content script tells us whether the HUD is active and which timeframe it analyses
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== "XAU_EXT_CONTENT") return;
    const msg = event.data;
    if (msg.type === "AUX_CONFIG") {
      // The chart announces its timeframe while the page loads, usually before the content
      // script listens: repeat it whenever the content script checks in.
      if (chartState.interval) {
        post({ type: "TV_SERIES_META", symbol: chartState.goldSymbol, interval: chartState.interval });
      }
      aux.enabled = Boolean(msg.enabled);
      aux.wantLtf = msg.interval || null;
      if (aux.enabled) aux.sync();
      else aux.disconnect();
    }
  });

  window.WebSocket = new Proxy(OrigWebSocket, {
    construct(Target, args) {
      const ws = new Target(...args);
      try {
        const url = String(args[0] || "");
        if (url.includes("tradingview.com")) attachInterceptor(ws);
      } catch (_) {}
      return ws;
    }
  });
})();
