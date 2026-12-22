(() => {
  if (document.getElementById("xau-tv-ext-root")) return;

  const SUPPORTED_TFS = ["1m", "5m", "15m", "30m", "1h", "4h"];
  const UI_TFS = ["1m", "5m", "15m", "30m", "1h", "4h"];
  const TF_LABELS = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4" };
  const tfLabel = (tf) => TF_LABELS[tf] || String(tf || "").toUpperCase();
  // WS candles older than this are considered stale (chart switched away from that TF)
  const WS_MAX_AGE_MS = { "4h": 30 * 60 * 1000, default: 5 * 60 * 1000 };
  const ANALYSIS_INTERVAL_MS = 1000;
  const isTradable = (sig) => ["BUY", "SELL", "BUY_STOP", "SELL_STOP"].includes(sig);
  const TF_MS = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "4h": 14400e3 };
  const Shared = globalThis.XauShared; // shared.js (loaded before this file)
  const pageLoadedAt = Date.now();
  const isChartPath = () => window.location.pathname.startsWith("/chart");
  // Results of tools/backtest.mjs (price action rules v3.4, PAXG data, spread $0.30, 12/2026). Re-run to update.
  const BACKTEST_NOTES = {
    "1m": "Backtest PA M1 trên PAXG (60 ngày): thắng 55%, +0.03R/kèo (trước 50%, 0R). Dùng khi ATR M5 > $10; M5 tốt hơn.",
    "5m": "PA M5 · TP1 1R · ATR từ $2 đến dưới $5. XAUUSDT 01/01–15/12/2026 · TP1 130/242 (53,7%) · +11,76R sau spread $0,50. Mẫu dùng để tinh chỉnh, chưa tính trượt giá.",
    "15m": "Backtest PA M15 trên PAXG (1 năm): thắng 51%, khoảng hòa vốn. Nên dùng M5.",
    "30m": "M30: chưa backtest luật Price Action. SL $5-10 thường nhỏ hơn 1 ATR: rất ít kèo.",
    "1h": "H1: SL scalping $5-10 nhỏ hơn 1 ATR H1, gần như không có kèo. Dùng M5 hoặc M1.",
    "4h": "H4: SL scalping $5-10 quá nhỏ so với biến động H4, gần như không có kèo. Dùng M5 hoặc M1."
  };
  // tools/backtest.mjs --limits with the scalping stop ($5-10, TP2 <= $20), PAXG, 12/2026
  const LIMIT_BT_NOTES = {
    "5m": "XAUUSDT M5, 01/01–15/12/2026 · Đặt SELL LIMIT trực tiếp tại vùng cho 251/538 lệnh đạt TP1 (46,7%), tổng −60,07R sau spread. Vùng dùng để theo dõi và chờ mẫu nến.",
    default: "Đặt LIMIT thẳng tại vùng lỗ trong backtest M5 (mọi hạng). Dùng vùng này để chờ mẫu nến Price Action, không đặt lệnh mù."
  };

  if (!localStorage.getItem("xau_cost_profile393")) {
    if (Number(localStorage.getItem("xau_cost_usd")) === 0.30) localStorage.setItem("xau_cost_usd","0.50");
    localStorage.setItem("xau_cost_profile393","1");
  }
  const state = {
    interval: localStorage.getItem("xau_v3_tf") || "5m",
    autoSyncTf: localStorage.getItem("xau_v3_autotf") !== "false",
    slMultiplier: parseFloat(localStorage.getItem("xau_v3_sl") || "1.5"),
    capital: parseFloat(localStorage.getItem("xau_v3_cap") || "1000"),
    riskPct: parseFloat(localStorage.getItem("xau_v3_risk") || "0.5"),
    oneTrade: localStorage.getItem("xau_v3_one") !== "false",
    cost: Number(localStorage.getItem("xau_cost_usd") ?? 0.50),
    maxLossDay: Number(localStorage.getItem("xau_v3_maxloss") ?? "2"),
    paSmc: localStorage.getItem("xau_pa_smc") === "true",
    useSmcFilter: localStorage.getItem("xau_v3_smc") !== "false",
    useNewsFilter: localStorage.getItem("xau_v3_news") !== "false",
    autoLogJournal: localStorage.getItem("xau_v3_autolog") !== "false",
    soundEnabled: localStorage.getItem("xau_v3_sound") !== "false",
    zaloToken: "",
    zaloChatId: "",
    zaloAuto: false,
    geminiApiKey: "",
    geminiModel: "",
    twelveDataKey: "",
    livePrice: null,
    prevTickPrice: null,
    lastWsTickAt: 0,
    chartInterval: null,
    auxStatus: "",
    journalCheckedAt: 0,
    userClosed: false,
    wsCandlesByTf: {},
    aiLockUntil: 0,
    journal: [],
    lastResult: null,
    lastScreenshotUrl: null
  };

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  let pollTimer = null;
  function safeSendMessage(message, callback) {
    if (!chrome?.runtime?.id) {
      callback?.({ ok: false, error: "Cần tải lại tiện ích" });
      if (pollTimer) clearInterval(pollTimer);
      return;
    }
    try {
      chrome.runtime.sendMessage(message, (res) => {
        const err = chrome.runtime.lastError;
        if (typeof callback === "function") {
          callback(err ? { ok: false, error: err.message } : res);
        }
      });
    } catch (_) {
      callback?.({ ok: false, error: "Mất kết nối tiện ích" });
      if (pollTimer) clearInterval(pollTimer);
    }
  }

  // ==================== WEB AUDIO API SOUND ALERT ====================
  let audioCtx = null;
  function playChime(kind = "bull") {
    if (!state.soundEnabled) return;
    try {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const notes =
        kind === "win"
          ? [523.25, 659.25, 783.99, 1046.5]
          : kind === "bear"
          ? [659.25, 523.25]
          : [783.99, 1046.5];

      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.24);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.25);
      });
    } catch (_) {}
  }

  const alertTimes = new Map();
  function maybeTriggerAlert(key, kind = "bull") {
    // One timer per alert: a market signal and a limit touch active together must not
    // reset each other's cooldown (that rang the chime on every tick)
    const now = Date.now();
    const cooldown = key.startsWith("LIMIT_") ? 600000 : 180000;
    if (now - (alertTimes.get(key) || 0) < cooldown) return false;
    alertTimes.set(key, now);
    if (alertTimes.size > 50) alertTimes.delete(alertTimes.keys().next().value);
    playChime(kind);
    return true;
  }

  // ==================== LOCALE-SAFE DOM LIVE PRICE & TOOLBAR PARSER ====================
  function extractDomLiveXauPrice() {
    const symbolEl = document.querySelector("#header-toolbar-symbol-search");
    const legendEl = document.querySelector('[data-name="legend-source-title"]');
    const combined = `${document.title} ${symbolEl?.textContent || ""} ${legendEl?.textContent || ""}`.toUpperCase();
    if (!combined.includes("XAU") && !combined.includes("GOLD")) return null;

    const title = document.title || "";
    // 1. US/EN thousands + dot decimal: e.g. 2,654.32
    const enComma = title.match(/\b(\d{1,2},\d{3}\.\d{1,3})\b/);
    if (enComma) {
      const v = parseFloat(enComma[1].replace(/,/g, ""));
      if (v >= 1500 && v <= 15000) return v;
    }
    // 2. EU/VN dot/space thousands + comma decimal: e.g. 2.654,32 or 2 654,32
    const euComma = title.match(/\b(\d{1,2}[.\s]\d{3},\d{1,3})\b/);
    if (euComma) {
      const v = parseFloat(euComma[1].replace(/[.\s]/g, "").replace(",", "."));
      if (v >= 1500 && v <= 15000) return v;
    }
    // 3. Direct dot decimal: e.g. 2654.32
    const dotDec = title.match(/\b(\d{4,5}\.\d{1,3})\b/);
    if (dotDec) {
      const v = parseFloat(dotDec[1]);
      if (v >= 1500 && v <= 15000) return v;
    }
    // 4. Direct comma decimal (1-2 decimals, not 3 digits which could be thousands): e.g. 2654,32
    const commaDec = title.match(/\b(\d{4,5},\d{1,2})\b/);
    if (commaDec) {
      const v = parseFloat(commaDec[1].replace(",", "."));
      if (v >= 1500 && v <= 15000) return v;
    }
    return null;
  }

  function detectToolbarTimeframe() {
    const container = document.querySelector("#header-toolbar-intervals");
    if (!container) return null;
    const btns = container.querySelectorAll("button");
    const activeBtn =
      container.querySelector('button[aria-checked="true"]') ||
      container.querySelector('[class*="isActive"]') ||
      (btns.length === 1 ? btns[0] : null);
    if (!activeBtn) return null;

    const valAttr = (activeBtn.getAttribute("data-value") || "").trim();
    const txt = (activeBtn.textContent || "").trim().toLowerCase();
    const mapAttr = { "1": "1m", "5": "5m", "15": "15m", "30": "30m", "60": "1h", "240": "4h" };
    if (mapAttr[valAttr]) return mapAttr[valAttr];
    if (txt === "1m" || txt === "1" || txt === "1p") return "1m";
    if (txt === "5m" || txt === "5" || txt === "5p") return "5m";
    if (txt === "15m" || txt === "15" || txt === "15p") return "15m";
    if (txt === "30m" || txt === "30" || txt === "30p") return "30m";
    if (txt === "1h" || txt === "60" || txt === "1g") return "1h";
    if (txt === "4h" || txt === "4g") return "4h";
    return null;
  }

  // ==================== FLOATING HUD UI ====================
  const root = document.createElement("div");
  root.id = "xau-tv-ext-root";
  root.classList.add("mx-syncing");
  if (!isChartPath()) {
    root.style.display = "none";
  }

  root.innerHTML = `
    <div class="xau-header" id="xau-drag-handle">
      <div class="xau-brand">
        <span class="xau-dot"></span>
        <span class="xau-brand-name">XAU / USD</span><button type="button" id="xau-open-btc">BTC/USD</button>
        <span class="mx-age" id="xau-age">Kết nối</span>
      </div>
      <div class="xau-price-wrap">
        <span class="xau-live-ticker" id="xau-live-ticker">--.--</span>
      </div>
      <div class="xau-header-btns">
        <button id="xau-sound-btn" title="Bật/Tắt chuông cảnh báo">${state.soundEnabled ? "🔔" : "🔕"}</button>
        <button id="xau-min-btn" title="Thu gọn / Mở rộng">—</button>
        <button id="xau-close-btn" title="Ẩn bảng (bấm biểu tượng extension để mở lại)">✕</button>
      </div>
    </div>

    <div class="xau-context-strip">
      <div class="xau-ctx-pill" id="xau-kz-pill">🕒 Đang xác định phiên...</div>
      <div class="xau-ctx-pill" id="xau-news-pill">📅 Đang tải lịch tin...</div>
    </div>

    <div class="xau-tabs">
      <button class="xau-tab-btn active" data-tab="analysis">Tín hiệu</button>
      <button class="xau-tab-btn" data-tab="detail">Phân tích</button>
      <button class="xau-tab-btn" data-tab="forecast">Dự báo</button>
      <button class="xau-tab-btn" data-tab="journal" id="xau-tab-journal-btn">Thống kê</button>
      <button class="xau-tab-btn" data-tab="settings">⚙</button>
    </div>

    <div class="xau-body">
      <!-- TAB 1: SIGNAL -->
      <div class="xau-tab-pane active" id="xau-pane-analysis">
        <div class="xau-controls">
          <div class="xau-tf-group">
            <button class="xau-auto-tf-btn ${state.autoSyncTf ? "active" : ""}" id="xau-auto-tf" title="Tự đồng bộ khung thời gian với chart TradingView">Auto</button>
            <button class="xau-tf-btn" data-tf="1m">M1</button>
            <button class="xau-tf-btn" data-tf="5m">M5</button>
            <button class="xau-tf-btn" data-tf="15m">M15</button>
            <button class="xau-tf-btn" data-tf="30m">M30</button>
            <button class="xau-tf-btn" data-tf="1h">H1</button>
            <button class="xau-tf-btn" data-tf="4h">H4</button>
          </div>
          <span class="xau-risk-chip" title="Scalping: SL đặt sau mẫu nến, giữ trong $5-10 (rộng hơn $10 thì bỏ kèo). TP1 M5 = 1R, khung khác = 0.9R, TP2 = 2R, tối đa $20">SL $5-10 · TP ≤ $20</span>
          <select class="xau-sl-select" id="xau-sl-mode" style="display:none" title="Hệ số ATR cho Stop Loss (chỉ dùng cho luật SMC cũ)">
            <option value="1.0">SL 1.0×</option>
            <option value="1.5">SL 1.5×</option>
            <option value="2.0">SL 2.0×</option>
          </select>
        </div>

        <div id="xau-trace" class="mx-trace"></div>
        <div class="xau-mtf-bar">
          <div class="xau-mtf-pill"><span class="tf-name" id="xau-h4-name">H4</span><span class="tf-val" id="xau-h4-bias">--</span></div>
          <div class="xau-mtf-pill"><span class="tf-name" id="xau-h1-name">H1</span><span class="tf-val" id="xau-h1-bias">--</span></div>
          <div class="xau-mtf-pill"><span class="tf-name" id="xau-ltf-name">M5</span><span class="tf-val" id="xau-ltf-bias">--</span></div>
        </div>
        <div class="fc-mini" id="xau-fc-mini" hidden title="Mở tab Dự báo"><span id="xau-fc-mini-txt"></span><span>Dự báo ›</span></div>

        <div class="xau-signal-box wait" id="xau-signal-card">
          <div class="xau-signal-top">
            <div>
              <div class="xau-signal-kicker" id="xau-signal-kicker">TÍN HIỆU</div>
              <div class="xau-signal-label" id="xau-signal-text">Đang khởi tạo...</div>
            </div>
            <div class="xau-conf-ring" id="xau-conf-ring" style="--p:0"><span id="xau-conf-text">--</span></div>
          </div>
          <details class="mx-reason"><summary>Cơ sở tín hiệu</summary>
          <div class="xau-score-meter" title="Điểm phe mua so với phe bán">
            <span class="sm-lbl buy">MUA <b id="xau-score-bull">-</b></span>
            <div class="sm-track"><div class="sm-bull" id="xau-sm-bull"></div><div class="sm-bear" id="xau-sm-bear"></div></div>
            <span class="sm-lbl sell"><b id="xau-score-bear">-</b> BÁN</span>
          </div>
          <div class="xau-poi-line"><span class="xau-poi-tag" id="xau-poi-status">Đang quét...</span></div>
          <div class="xau-vision-preview" id="xau-vision-preview">
            <img id="xau-vision-thumb" alt="Chart" />
            <span>Gemini đã đọc ảnh chart + dữ liệu H4/khung vào lệnh</span>
          </div>
          <ul class="xau-reasons" id="xau-reasons-list">
            <li>Đang kết nối luồng giá real-time trên TradingView...</li>
          </ul>
          </details>
          <div class="xau-ai-note" id="xau-ai-note"></div>
        </div>

        <details class="mx-fold mx-values" id="xau-levels-fold"><summary id="xau-levels-title">Mức tham khảo</summary>
        <div class="xau-levels">
          <div class="xau-lvl entry"><span class="lv-k" id="xau-entry-label">Entry</span><span class="lv-v" id="xau-entry">--</span></div>
          <div class="xau-lvl sl"><span class="lv-k">Stop Loss</span><span class="lv-v" id="xau-sl">--</span></div>
          <div class="xau-lvl tp"><span class="lv-k">① Lệnh 1 · TP1 <span id="xau-tp1-rr"></span> <i id="xau-lot1">--</i></span><span class="lv-v" id="xau-tp1">--</span></div>
          <div class="xau-lvl tp"><span class="lv-k">② Lệnh 2 · TP2 <span id="xau-tp2-rr"></span> <i id="xau-lot2">--</i></span><span class="lv-v" id="xau-tp2">--</span></div>
          <div class="xau-lvl-note">Vào 2 lệnh cùng Entry, cùng SL. Lệnh 1 chốt → dời SL lệnh 2 về Entry.</div>
        </div>

        </details><details class="mx-fold mx-values"><summary>Vốn và khối lượng</summary>
        <div class="xau-risk-box">
          <div class="xau-input-group">
            <label>Vốn ($)</label>
            <input type="number" id="xau-cap-input" min="10" step="50" value="${state.capital}" />
          </div>
          <div class="xau-input-group">
            <label>Rủi ro (%)</label>
            <input type="number" id="xau-risk-input" min="0.1" max="20" step="0.1" value="${state.riskPct}" />
          </div>
          <div class="xau-lot-result">
            <span id="xau-risk-usd">Rủi ro: $--</span>
            <span class="xau-lot-highlight" id="xau-lot-size">-- Lot</span>
          </div>
        </div>

        </details>
        <div class="xau-actions">
          <button class="xau-btn xau-btn-primary" id="xau-refresh-btn" title="Phân tích lại ngay">Quét</button>
          <button class="xau-btn xau-btn-gemini" id="xau-vision-btn" title="Chụp chart + gửi dữ liệu cho Gemini">AI</button>
          <button class="xau-btn xau-btn-log" id="xau-log-btn" title="Lưu kèo hiện tại vào Thống kê">Lưu</button>
          <button class="xau-btn xau-btn-secondary" id="xau-copy-btn" title="Copy thông số lệnh">Copy</button>
          <button class="xau-btn xau-btn-zalo" id="xau-zalo-btn" title="Gửi kèo qua Zalo (cài Bot Zalo trong ⚙)">Zalo</button>
        </div>

        <div class="mx-title">Đa khung <small>Chọn một hàng để chuyển khung</small></div>
        <div id="xau-mx-board" class="mx-board"></div>
        <p class="mx-caption">✓ Đã lưu · Giá LIMIT là vùng tham khảo</p>
        <div class="mx-limit"><div class="mx-title">Chi tiết LIMIT <small id="xau-mx-tf">M5</small></div>
        <div class="xau-limit-list" id="xau-limit-list">
          <div class="xau-empty">Đang tìm vùng giá...</div>
        </div>
        <div class="xau-limit-bt" id="xau-limit-bt"></div></div>

        <div class="xau-feed-warn" id="xau-feed-warn"></div>
        <div class="xau-status-bar">
          <span id="xau-sync-badge">Nguồn: --</span>
          <span id="xau-time-badge">--:--:--</span>
        </div>
      </div>

      <!-- TAB 2: DETAILED ANALYSIS -->
      <div class="xau-tab-pane" id="xau-pane-detail">
        <div class="xau-verdict" id="xau-verdict">Đang phân tích...</div>

        <div class="xau-section-title"><span>🧱 Bản đồ hỗ trợ / kháng cự</span><span class="xau-legend">★ độ mạnh vùng</span></div>
        <div class="xau-ladder" id="xau-ladder"></div>

        <div class="xau-section-title"><span>🧭 Kịch bản</span></div>
        <div id="xau-scenarios"></div>

        <div id="xau-detail-sections"></div>

        <div class="xau-section-title"><span>🧮 Bảng điểm</span><span class="xau-legend" id="xau-score-rule"></span></div>
        <div class="xau-score-parts" id="xau-score-parts"></div>

        <div class="xau-section-title"><span>🧩 Vùng SMC gần nhất (nến đóng)</span></div>
        <div class="xau-smc-grid" id="xau-smc-panel">
          <div class="xau-smc-item"><span>Bull OB</span><span class="smc-bull" id="xau-bull-ob">--</span></div>
          <div class="xau-smc-item"><span>Bear OB</span><span class="smc-bear" id="xau-bear-ob">--</span></div>
          <div class="xau-smc-item"><span>Bull FVG</span><span class="smc-bull" id="xau-bull-fvg">--</span></div>
          <div class="xau-smc-item"><span>Bear FVG</span><span class="smc-bear" id="xau-bear-fvg">--</span></div>
          <div class="xau-smc-item"><span>Phiên Á H/L</span><span class="smc-neutral" id="xau-asian-hl">--</span></div>
          <div class="xau-smc-item"><span>Sweep</span><span class="smc-neutral" id="xau-sweep-lbl">--</span></div>
        </div>
      </div>

      <!-- TAB 3: JOURNAL -->
      <div class="xau-tab-pane" id="xau-pane-journal">
        <div id="xau-demo"></div><div class="xau-stats-grid">
          <div class="xau-stat-card"><span class="st-lbl">Đã đóng / Tổng</span><span class="st-val" id="xau-st-total">0</span></div>
          <div class="xau-stat-card"><span class="st-lbl">Win (TP1)</span><span class="st-val pos" id="xau-st-wr1">0%</span></div>
          <div class="xau-stat-card"><span class="st-lbl">Đạt TP2</span><span class="st-val pos" id="xau-st-wr2">0%</span></div>
          <div class="xau-stat-card"><span class="st-lbl">R trước phí</span><span class="st-val" id="xau-st-netr">0.0R</span></div>
        </div>
        <div class="xau-bt-note" id="xau-m5-stats"></div>
        <div class="xau-journal-toolbar">
          <span>Tự chấm TP/SL theo giá real-time · <b id="xau-day-loss"></b></span>
          <button class="xau-clear-btn" id="xau-clear-journal">Xóa lịch sử</button>
        </div>
        <div class="xau-journal-list" id="xau-journal-list">
          <div class="xau-empty">Chưa có kèo nào được ghi nhận.</div>
        </div>
      </div>

      <!-- TAB: FORECAST FROM HISTORY -->
      <div class="xau-tab-pane" id="xau-pane-forecast">
        <div class="xau-tf-group" role="group" aria-label="Khung dự báo">
          ${UI_TFS.map((tf) => `<button class="xau-tf-btn" data-tf="${tf}">${tfLabel(tf)}</button>`).join("")}
        </div>
        <div id="xau-fc-body"><div class="xau-empty">Mở tab này để đọc dữ liệu quá khứ và dự báo.</div></div>
        <button class="xau-save-settings-btn" id="xau-fc-reload">🔄 Tải lại dữ liệu &amp; dự báo</button>
      </div>

      <!-- TAB 4: SETTINGS -->
      <div class="xau-tab-pane" id="xau-pane-settings">
        <div class="xau-setting-group">
          <div class="xau-setting-row">
            <label>Gemini API Key <span class="xau-hint">(cho AI · lấy miễn phí tại aistudio.google.com/apikey)</span></label>
            <input type="password" id="xau-gemini-key" placeholder="AIza... hoặc AQ...." autocomplete="off" />
          </div>
          <div class="xau-setting-row">
            <label>Model Gemini</label>
            <input id="xau-gemini-model" list="xau-gemini-models" placeholder="gemini-flash-latest (tự chọn)" autocomplete="off" />
            <datalist id="xau-gemini-models">
              <option value="gemini-flash-latest">Flash mới nhất (khuyên dùng)</option>
              <option value="gemini-flash-lite-latest">Flash Lite mới nhất (nhiều lượt miễn phí hơn)</option>
              <option value="gemini-3.5-flash-lite">Flash Lite 3.5</option>
            </datalist>
            <small class="xau-hint">Để trống để tự chọn. Nếu Google ngừng một model, extension tự chuyển sang model Flash khác mà key của bạn dùng được.</small>
          </div>
          <div class="xau-setting-row">
            <label>Twelve Data API Key <span class="xau-hint">(tùy chọn · nguồn nến XAU/USD dự phòng)</span></label>
            <input type="password" id="xau-td-key" placeholder="Để trống nếu dùng luồng TradingView" autocomplete="off" />
          </div>
        </div>

        <div class="xau-setting-group">
          <div class="xau-setting-row">
            <label>Zalo Bot Token <span class="xau-hint">(gửi kèo về Zalo của bạn)</span></label>
            <input type="password" id="xau-zalo-token" placeholder="123456789:abc..." autocomplete="off" />
            <small class="xau-hint">Trong Zalo: tìm "Zalo Bot Manager" → Tạo bot → Zalo gửi token cho bạn. Sau đó nhắn 1 tin bất kỳ cho bot vừa tạo.</small>
          </div>
          <div class="xau-setting-row">
            <label>Chat ID nhận tin</label>
            <div class="xau-inline">
              <input id="xau-zalo-chat" placeholder="Bấm Lấy chat ID" autocomplete="off" />
              <button class="xau-mini-btn" id="xau-zalo-find">Lấy chat ID</button>
              <button class="xau-mini-btn" id="xau-zalo-test">Gửi thử</button>
            </div>
            <small class="xau-hint" id="xau-zalo-status"></small>
          </div>
          <label class="xau-switch-row"><span>Tự gửi qua Zalo: kèo mới, giá chạm vùng lệnh chờ, khớp / TP / SL</span><input type="checkbox" id="xau-chk-zalo" /></label>
        </div>

        <div class="xau-setting-group">
          <label class="xau-switch-row"><span>Price Action + xác nhận SMC cùng chiều</span><input type="checkbox" id="xau-pa-smc" ${state.paSmc ? "checked" : ""} /></label>
          <label class="xau-switch-row" style="display:none"><span>Bộ lọc SMC (luật cũ)</span><input type="checkbox" id="xau-chk-smc" ${state.useSmcFilter ? "checked" : ""} /></label>
          <label class="xau-switch-row"><span>Chỉ 1 kèo cùng lúc: có lệnh đang chờ/chạy thì không báo kèo mới</span><input type="checkbox" id="xau-chk-one" ${state.oneTrade ? "checked" : ""} /></label>
          <label class="xau-switch-row">Chi phí khứ hồi ước tính (USD/oz, gồm spread, phí và trượt giá)<input id="xau-cost" type="number" min="0" step="0.01" value="${state.cost}" class="xau-mini-num"></label>
          <label class="xau-switch-row"><span>Nghỉ sau <input type="number" id="xau-maxloss" min="0" max="10" step="1" value="${state.maxLossDay}" class="xau-mini-num" /> lệnh thua trong ngày (0 = tắt). Backtest: 2 lệnh giảm sụt vốn tối đa một nửa</span></label>
          <label class="xau-switch-row"><span>Khóa lệnh market khi có tin đỏ USD (±20 phút)</span><input type="checkbox" id="xau-chk-news" ${state.useNewsFilter ? "checked" : ""} /></label>
          <label class="xau-switch-row"><span>Tự động lưu kèo market mới vào Thống kê</span><input type="checkbox" id="xau-chk-autolog" ${state.autoLogJournal ? "checked" : ""} /></label>
        </div>

        <button class="xau-save-settings-btn" id="xau-save-settings">Lưu cấu hình</button>
      </div>
    </div>
  `;

  document.body.appendChild(root);
  root.querySelector("#xau-open-btc").onclick = () => safeSendMessage({ type: "OPEN_BTC" });

  const Market = globalThis.XauMarket;
  const book = Market.createBook();
  const demo = XauDemo.mount(root.querySelector("#xau-demo"), {
    read: async () => (await chrome.storage.local.get(XauDemo.key))[XauDemo.key],
    write: value => chrome.storage.local.set({[XauDemo.key]:value}),
    feed: () => state.symbol || "TradingView XAUUSD",
    settings: () => [state.cost,state.oneTrade,state.maxLossDay,state.useSmcFilter,state.useNewsFilter,state.slMultiplier,...(state.paSmc?["PA+SMC"]:[])],
    eligible: () => state.interval === "5m" && state.autoLogJournal && isChartPath() && !!state.symbol && /XAUUSD|GOLD/i.test(state.symbol)
  });
  const fresh = () => Shared.isGoldMarketOpen() && Date.now() - (state.lastQuoteAt || 0) < 10000;
  function aligned(data) {
    const now = Date.now(), f = data?.frame;
    if (!fresh() || !f || f.tf !== state.interval) return false;
    const valid = (t, tf) => now >= t && now < t + TF_MS[tf];
    return valid(f.openTime, f.tf) && valid(f.h4Time, "4h") &&
      (TF_MS[f.tf] >= TF_MS["1h"] || valid(f.h1Time, "1h"));
  }
  function drawBoard() {
    const el = root.querySelector("#xau-mx-board");
    const html = book.html(state.interval, state.journal, fresh(), Date.now(), state.cost);
    if (el._lastHtml !== html) { el.innerHTML = html; el._lastHtml = html; }
  }
  const slSelect = root.querySelector("#xau-sl-mode");
  slSelect.value = state.slMultiplier.toFixed(1);

  try {
    chrome.storage.local.get(["geminiApiKey", "geminiModel", "twelveDataKey", "xauSignalJournal", "xauJournalCheckedAt", "zaloToken", "zaloChatId", "zaloAuto"], (res) => {
      if (chrome.runtime.lastError || !res) return;
      state.zaloToken = res.zaloToken || "";
      state.zaloChatId = res.zaloChatId || "";
      state.zaloAuto = !!res.zaloAuto;
      root.querySelector("#xau-zalo-token").value = state.zaloToken;
      root.querySelector("#xau-zalo-chat").value = state.zaloChatId;
      root.querySelector("#xau-chk-zalo").checked = state.zaloAuto;
      if (res.geminiApiKey) {
        state.geminiApiKey = res.geminiApiKey;
        root.querySelector("#xau-gemini-key").value = res.geminiApiKey;
      }
      if (res.geminiModel && !["gemini-2.5-flash", "gemini-2.0-flash"].includes(res.geminiModel)) {
        state.geminiModel = res.geminiModel;
        root.querySelector("#xau-gemini-model").value = res.geminiModel;
      }
      if (res.twelveDataKey) {
        state.twelveDataKey = res.twelveDataKey;
        root.querySelector("#xau-td-key").value = res.twelveDataKey;
      }
      if (Array.isArray(res.xauSignalJournal)) state.journal = res.xauSignalJournal;
      renderJournalUI();
      // Last moment open trades were checked against live prices (before this page load)
      state.journalCheckedAt = Number(res.xauJournalCheckedAt) || 0;
    });
  } catch (_) {}

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local" || !changes.xauSignalJournal) return;
    const next = changes.xauSignalJournal.newValue || [];
    if (!Array.isArray(next) || JSON.stringify(next) === JSON.stringify(state.journal)) return;
    state.journal = next;
    renderJournalUI();
    drawBoard();
  });

  // ==================== TAB NAVIGATION ====================
  function switchTab(tabName) {
    root.querySelectorAll(".xau-tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    root.querySelectorAll(".xau-tab-pane").forEach((p) => {
      p.classList.toggle("active", p.id === `xau-pane-${tabName}`);
    });
    if (tabName === "forecast") {
      fc.paint();
      fc.sync();
    }
  }

  const fc = XauForecast.createView({
    active: () => state.lastResult?.frame && { ...state.lastResult.frame,
      feed: state.lastResult.feedSource?.includes("PAXG") ? "PAXG" : "XAUUSDT" },
    request: (tf, feed, full) => new Promise((resolve, reject) =>
      safeSendMessage({ type: "XAU_FORECAST", tf, feed, full }, (res) =>
        res?.ok ? resolve(res.data) : reject(new Error(res?.error || "Không tải được lịch sử")))),
    mini: root.querySelector("#xau-fc-mini"), text: root.querySelector("#xau-fc-mini-txt"),
    panel: root.querySelector("#xau-fc-body"), visible: () => root.querySelector("#xau-pane-forecast").classList.contains("active"),
    label: tfLabel
  });
  root.querySelectorAll(".xau-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  root.querySelector("#xau-fc-mini").addEventListener("click", () => switchTab("forecast"));
  root.querySelector("#xau-fc-reload").addEventListener("click", () => fc.sync(true));
  root.querySelector("#xau-mx-board").addEventListener("click", (e) => {
    const tf = e.target.closest("[data-frame]")?.dataset.frame;
    if (UI_TFS.includes(tf)) root.querySelector(`.xau-tf-btn[data-tf="${tf}"]`).click();
  });

  // ==================== SIGNAL JOURNAL & REAL-TIME TRACKER ====================
  function persistJournal() {
    if (chrome?.runtime?.id) {
      chrome.storage.local.set({ xauSignalJournal: state.journal.slice(0, 100) });
    }
    renderJournalUI();
  }

  function recordSignalToJournal(data, isManual = false) {
    if (!data || !data.setup) return false;
    const actionable = isTradable(data.signal) || ["BUY_LIMIT", "SELL_LIMIT"].includes(data.signal);
    if (!isManual && (!actionable || data.confidence < 66)) return false;

    const side = data.activeSide;
    const isLimit = data.signal.includes("LIMIT");
    const isStop = data.signal.endsWith("_STOP");
    const tf = state.interval.toUpperCase();
    if (!aligned(data) || (isManual && actionable &&
        (Shared.signalGate(state.journal, data, tf, { cost: state.cost, maxLossPerDay: state.maxLossDay, oneAtATime: state.oneTrade }).blocked || (isStop && book.get(state.interval)?.triggered)))) return false;

    const currentPrice = state.livePrice || data.livePrice || data.setup.entry;
    const item = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      createdPrice: Number(currentPrice.toFixed(2)),
      approachedEntry: false,
      tf,
      signal: actionable ? data.signal : `${side}_MANUAL`,
      side,
      source: String(data.source || "").startsWith("GEMINI") ? "AI" : String(data.source || "").startsWith("PA") ? "PA" : "SMC",
      costUsd: state.cost,
      autoStrategy: isManual ? null : data.source,
      entry: Number(data.setup.entry.toFixed(2)),
      sl: Number(data.setup.sl.toFixed(2)),
      tp1: Number(data.setup.tp1.toFixed(2)),
      tp2: Number(data.setup.tp2.toFixed(2)),
      status: isLimit || isStop ? "PENDING" : "ACTIVE",
      ...(isStop ? { entryType: "STOP", expiresAt: data.setup.expiresAt, maxTp: 20 } : {}),
      pattern: data.setup.pattern?.name || null,
      hitTp1: false,
      rMultiple: 0
    };

    if (!isManual) demo.add(item, data.frame?.openTime, state.demoQuote?.symbol === state.symbol ? state.demoQuote : null);
    state.journal.unshift(item);
    if (state.journal.length > 100) state.journal = state.journal.slice(0, 100);
    persistJournal();
    return true;
  }

  // A pending order from the support / resistance plans (same lifecycle as the backtest --limits)
  function recordLimitPlan(plan) {
    const tf = state.interval.toUpperCase();
    if (Shared.watchOnly(plan,state.interval) || Shared.costBlocked(plan, state.cost) || Shared.hasOpenLimitPlan(state.journal, plan, tf)) return false;
    const price = state.livePrice || state.lastResult?.livePrice || plan.entry;
    state.journal.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      createdPrice: Number(price.toFixed(2)),
      expiresAt: plan.expiresAt,
      approachedEntry: false,
      tf,
      signal: plan.signal,
      side: plan.side,
      source: `S/R ${plan.grade}`,
      entry: Number(plan.entry.toFixed(2)),
      sl: Number(plan.sl.toFixed(2)),
      tp1: Number(plan.tp1.toFixed(2)),
      tp2: Number(plan.tp2.toFixed(2)),
      status: "PENDING",
      hitTp1: false,
      rMultiple: 0
    });
    if (state.journal.length > 100) state.journal = state.journal.slice(0, 100);
    persistJournal();
    return true;
  }

  // Same lifecycle rules as tools/backtest.mjs (shared.js → stepTrade)
  let checkedAtSavedAt = 0;
  function stepJournal(hi, lo, now, close) {
    let changed = false;

    for (const t of state.journal) {
      const ev = Shared.stepTrade(t, { hi, lo, now, close });
      if (!ev) continue;
      changed = true;
      if (ev === "TP1" || ev === "TP2") playChime("win");
      if (ev === "FILL") playChime(t.side === "BUY" ? "bull" : "bear");
      if (ev !== "CANCEL") zaloAutoSend(Shared.eventText(t, ev));
    }
    if (changed) persistJournal();
    markJournalChecked(now);
  }

  // Remember up to when open trades were checked, so a later page load can replay the gap
  function markJournalChecked(now) {
    state.journalCheckedAt = now;
    if (now - checkedAtSavedAt > 20000 && chrome?.runtime?.id) {
      checkedAtSavedAt = now;
      chrome.storage.local.set({ xauJournalCheckedAt: now });
    }
  }

  const journalTick = Market.journalStream({
    trades: () => state.journal, lastChecked: () => state.journalCheckedAt, apply: stepJournal, persist: persistJournal,
    history: async () => {
      const symbol = state.symbol;
      for (let i = 0; i < 20; i++) {
        if (symbol && state.symbol !== symbol) return [];
        const bars = freshWsCandles("1m")?.candles;
        if (Market.current(bars, "1m", Date.now())) return bars;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return [];
    }
  });

  function renderJournalUI() {
    const tabBtn = root.querySelector("#xau-tab-journal-btn");
    tabBtn.textContent = state.journal.length ? `Thống kê (${state.journal.length})` : "Thống kê";

    const st = Shared.journalStats(state.journal);
    root.querySelector("#xau-m5-stats").textContent = Shared.m5Summary(state.journal);
    const netR = st.netR;
    const dayGate = Shared.riskGate(state.journal, { maxLossPerDay: state.maxLossDay });
    root.querySelector("#xau-day-loss").textContent =
      state.maxLossDay > 0 ? `Hôm nay thua ${dayGate.losses}/${state.maxLossDay} lệnh${dayGate.blocked ? " → NGHỈ" : ""}` : `Hôm nay thua ${dayGate.losses} lệnh`;
    root.querySelector("#xau-st-total").textContent = `${st.closed}/${st.total}`;
    root.querySelector("#xau-st-wr1").textContent = `${Math.round(st.winRate1 * 100)}%`;
    root.querySelector("#xau-st-wr2").textContent = `${Math.round(st.winRate2 * 100)}%`;

    const netEl = root.querySelector("#xau-st-netr");
    netEl.textContent = `${netR >= 0 ? "+" : ""}${netR.toFixed(1)}R`;
    netEl.className = `st-val ${netR > 0 ? "pos" : netR < 0 ? "neg" : ""}`;

    const listEl = root.querySelector("#xau-journal-list");
    if (state.journal.length === 0) {
      listEl.innerHTML = `<div class="xau-empty">Chưa có kèo nào được ghi nhận.</div>`;
      return;
    }

    const badgeMap = {
      PENDING: { cls: "j-pending", txt: "CHỜ KHỚP LIMIT" },
      ACTIVE: { cls: "j-active", txt: "ĐANG CHẠY" },
      RUN_TP2: { cls: "j-tp1", txt: "L1 ĂN TP1 · L2 CHẠY" },
      TP1_BE: { cls: "j-tp1", txt: "L1 ĂN TP1 · L2 HÒA" },
      TP2: { cls: "j-tp2", txt: "ĂN CẢ TP1 + TP2" },
      SL: { cls: "j-sl", txt: "CHẠM SL (-1.0R)" },
      CANCELLED: { cls: "j-pending", txt: "HẾT HẠN / HỦY" }
    };

    listEl.innerHTML = state.journal
      .slice(0, 30)
      .map((t) => {
        const b =
          t.status === "PENDING" && t.entryType === "STOP"
            ? { cls: "j-pending", txt: "CHỜ KHỚP STOP" }
            : badgeMap[t.status] || { cls: "j-pending", txt: escapeHtml(t.status) };
        const timeStr = new Date(t.createdAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
        return `
          <div class="xau-j-item ${t.side === "BUY" ? "buy" : "sell"}">
            <div class="xau-j-top">
              <span class="j-side">${escapeHtml(t.signal.replace("_", " "))} · ${escapeHtml(t.tf)} <i>${escapeHtml(t.source)}${t.pattern ? ` · ${escapeHtml(t.pattern)}` : ""}</i></span>
              <span class="j-badge ${b.cls}"${t.gapUnverified ? ' title="Thiếu dữ liệu trong một phần thời gian theo dõi"' : ""}>${b.txt}${t.gapUnverified ? " ⚠" : ""}</span>
            </div>
            <div class="xau-j-sub">
              <span>E: ${Number(t.entry).toFixed(1)} | SL: ${Number(t.sl).toFixed(1)} | TP: ${Number(t.tp1).toFixed(1)} / ${Number(t.tp2).toFixed(1)}</span>
              <span>${escapeHtml(timeStr)}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // ==================== REAL-TIME TICK HANDLER ====================
  let tickFlashTimer = null;
  function onRealTimeTick(price, hi = price, lo = price) {
    if (!Number.isFinite(price) || price < 1000) return;
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) hi = lo = price;
    state.lastQuoteAt = Date.now();
    if (Shared.isGoldMarketOpen()) book.tick(hi, lo);
    const prev = state.livePrice;
    state.prevTickPrice = prev;
    state.livePrice = price;

    const tickerEl = root.querySelector("#xau-live-ticker");
    tickerEl.textContent = price.toFixed(2);
    if (prev && price !== prev) {
      tickerEl.classList.remove("tick-up", "tick-down");
      tickerEl.classList.add(price > prev ? "tick-up" : "tick-down");
      clearTimeout(tickFlashTimer);
      tickFlashTimer = setTimeout(() => tickerEl.classList.remove("tick-up", "tick-down"), 350);
    }

    if (aligned(state.lastResult) && state.useSmcFilter && !state.lastResult.news?.isDanger) {
      const { nearestBullOB, nearestBullFVG, nearestBearOB, nearestBearFVG } = state.lastResult.smc;
      const smcPanel = root.querySelector("#xau-poi-status");
      const poiTag = root.querySelector("#xau-poi-status");

      const pad = Math.max(0.15, 0.03 * (state.lastResult.mtf?.ltfAtr || 0));
      const checkTouch = (z) => z && price >= z.bottom - pad && price <= z.top + pad;
      if (checkTouch(nearestBullOB) || checkTouch(nearestBullFVG)) {
        const z = checkTouch(nearestBullOB) ? nearestBullOB : nearestBullFVG;
        smcPanel.classList.add("poi-touch");
        poiTag.textContent = `⚡ CHẠM ${z.type} (${z.bottom.toFixed(1)})`;
        maybeTriggerAlert(`TOUCH_BULL_${z.bottom.toFixed(1)}`, "bull");
      } else if (checkTouch(nearestBearOB) || checkTouch(nearestBearFVG)) {
        const z = checkTouch(nearestBearOB) ? nearestBearOB : nearestBearFVG;
        smcPanel.classList.add("poi-touch");
        poiTag.textContent = `⚡ CHẠM ${z.type} (${z.top.toFixed(1)})`;
        maybeTriggerAlert(`TOUCH_BEAR_${z.top.toFixed(1)}`, "bear");
      } else {
        smcPanel.classList.remove("poi-touch");
      }
    }

    updateLimitDistances(price);

    if (fresh()) {
      demo.tick(Math.max(hi,price), Math.min(lo,price), Date.now(), price);
      journalTick(Math.max(hi,price), Math.min(lo,price), Date.now(), price);
    }
  }

  // ==================== LISTEN TO MAIN-WORLD WEBSOCKET HOOK ====================
  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "XAU_TV_WS_HOOK") return;
    const msg = event.data;

    if (msg.type === "TV_BBO") {
      state.demoQuote = {bid:msg.bid, ask:msg.ask, at:msg.at, symbol:msg.symbol, source:"TradingView " + msg.symbol};
    } else if (msg.type === "TV_TICK" && typeof msg.price === "number") {
      state.lastWsTickAt = Date.now();
      const hi = typeof msg.hi === "number" ? msg.hi : msg.price;
      const lo = typeof msg.lo === "number" ? msg.lo : msg.price;
      onRealTimeTick(msg.price, hi, lo);
    } else if (msg.type === "TV_AUX_STATUS") {
      state.auxStatus = msg.state === "error" ? `lỗi: ${msg.detail}` : msg.state;
    } else if (msg.type === "TV_SERIES_META" && msg.interval) {
      if (msg.symbol && state.symbol && state.symbol !== msg.symbol) {
        state.wsCandlesByTf = {};
        state.lastQuoteAt = state.lastWsTickAt = 0;
        book.clear();
        timeframeRevision++;
        showPending();
      }
      state.symbol = msg.symbol;
      state.chartInterval = msg.interval;
      if (state.autoSyncTf && UI_TFS.includes(msg.interval) && msg.interval !== state.interval) {
        state.interval = msg.interval;
        localStorage.setItem("xau_v3_tf", state.interval);
        updateTfActiveUI();
        runAlgoAnalysis(true);
      }
    } else if (msg.type === "TV_CANDLES" && Array.isArray(msg.candles)) {
      // Strictly validate interval so Daily/Weekly/3m candles never overwrite M15 cache
      if (!SUPPORTED_TFS.includes(msg.interval)) return;
      const tf = msg.interval;
      // Kept locally with its receive time; sent to the background only with an analysis request
      if (!Market.validBar(msg.candles.at(-1)) || msg.candles.at(-1).time < state.wsCandlesByTf[tf]?.candles.at(-1)?.time) return;
      state.wsCandlesByTf[tf] = { candles: msg.candles, receivedAt: Date.now(), origin: msg.origin || "chart" };

      if ((msg.isBarClose && tf === state.interval) || (!state.lastResult && tf === state.interval)) {
        runAlgoAnalysis(false);
      }
      if (msg.isBarClose && tf === state.interval && state.lastResult?.frame.openTime !== msg.candles.at(-1).time) fc.reset();
    }
  });

  // ==================== DOM MUTATION OBSERVER (TITLE TICKS & TOOLBAR TF) ====================
  const titleEl = document.querySelector("title");
  if (titleEl) {
    const titleObs = new MutationObserver(() => {
      const p = extractDomLiveXauPrice();
      if (p && p !== state.livePrice && Date.now() - state.lastWsTickAt > 1500) onRealTimeTick(p);
    });
    titleObs.observe(titleEl, { childList: true, characterData: true, subtree: true });
  }

  function syncToolbarIntervalIfNeeded() {
    if (!state.autoSyncTf) return;
    const detected = detectToolbarTimeframe();
    if (detected && UI_TFS.includes(detected) && detected !== state.interval) {
      state.interval = detected;
      localStorage.setItem("xau_v3_tf", state.interval);
      updateTfActiveUI();
      runAlgoAnalysis(true);
    }
  }

  const headerObserver = new MutationObserver(() => syncToolbarIntervalIfNeeded());
  setTimeout(() => {
    const tb = document.querySelector("#header-toolbar-intervals");
    if (tb) headerObserver.observe(tb, { attributes: true, childList: true, subtree: true });
  }, 1500);

  // ==================== RENDER ANALYSIS ====================
  let displayedInterval = state.interval;
  let timeframeRevision = 0;
  function updateTfActiveUI() {
    if (displayedInterval !== state.interval) {
      displayedInterval = state.interval;
      timeframeRevision++;
      state.lastResult = null;
      fc.reset();
      root.classList.add("mx-syncing");
      state.aiLockUntil = 0;
      root.querySelector("#xau-limit-list").textContent = "";
      root.querySelector("#xau-signal-text").textContent = `Đang tải ${tfLabel(state.interval)}…`;
    }
    root.querySelectorAll(".xau-tf-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tf === state.interval);
    });
    root.querySelector("#xau-auto-tf").classList.toggle("active", state.autoSyncTf);
    root.querySelector("#xau-ltf-name").textContent = tfLabel(state.interval);
    syncAuxFeed();
    drawBoard();
  }

  // The page hook opens an auxiliary TradingView feed for H4 + the HUD timeframe
  // (when the chart shows another TF). Only while the HUD is shown on a chart page.
  function syncAuxFeed() {
    window.postMessage(
      {
        source: "XAU_EXT_CONTENT",
        type: "AUX_CONFIG",
        enabled: isChartPath() && root.style.display !== "none",
        interval: state.interval
      },
      "*"
    );
  }
  updateTfActiveUI();

  function formatZone(z) {
    if (!z) return "Trống";
    return `${z.bottom.toFixed(1)}-${z.top.toFixed(1)}`;
  }

  function updateLotUI() {
    const riskMoney = (state.capital * state.riskPct) / 100;
    root.querySelector("#xau-risk-usd").textContent = `Rủi ro: $${riskMoney.toFixed(2)}`;
    if (!state.lastResult) return;

    const lots = Shared.splitLots(state.capital, state.riskPct, state.lastResult.setup.slUsd);
    const lotEl = root.querySelector("#xau-lot-size");
    lotEl.textContent = `2 × ${lots.each.toFixed(2)} Lot${lots.overRisk ? " ⚠️" : ""}`;
    lotEl.title = lots.overRisk
      ? `Lot tối thiểu 0.01 mỗi lệnh: rủi ro thực tế $${lots.realRisk.toFixed(2)} (> $${riskMoney.toFixed(2)} bạn chọn)`
      : `Rủi ro thực tế cả 2 lệnh: $${lots.realRisk.toFixed(2)}`;
    root.querySelector("#xau-lot1").textContent = `${lots.each.toFixed(2)} lot`;
    root.querySelector("#xau-lot2").textContent = `${lots.each.toFixed(2)} lot`;
  }

  const fmt = (x, d = 2) => (Number.isFinite(Number(x)) ? Number(x).toFixed(d) : "--");
  const stars = (n) => "★".repeat(n) + "☆".repeat(Math.max(0, 3 - n));
  const toneCls = (t) => (t ? ` t-${t}` : "");

  function setAiNote(text, kind = "info") {
    const el = root.querySelector("#xau-ai-note");
    el.textContent = text || "";
    el.className = `xau-ai-note ${text ? "show " + kind : ""}`;
  }

  function showPending() {
    if (state.lastResult) fc.reset();
    state.lastResult = null;
    root.classList.add("mx-syncing");
    root.querySelector("#xau-signal-card").className = "xau-signal-box wait";
    root.querySelector("#xau-signal-text").textContent = !Shared.isGoldMarketOpen() ? "Thị trường đóng cửa" :
      fresh() ? "Đang đồng bộ nến" : "Chờ giá mới";
    drawBoard();
  }

  function renderAnalysis(data) {
    if (!aligned(data)) {
      showPending();
      return;
    }
    root.classList.remove("mx-syncing");
    const now = Date.now();
    const price = state.livePrice || data.livePrice;
    const all = Object.fromEntries(SUPPORTED_TFS.map((tf) => [tf, freshWsCandles(tf)?.candles]));
    book.refresh(all, state.interval, price, "⚡ LIVE TV", now, {
      useNewsFilter: state.useNewsFilter, newsInfo: data.news, paOpts: {requireSmc: state.paSmc}, useSmcFilter: state.useSmcFilter
    });
    book.put(state.interval, data, price, data.feedSource, now);
    state.lastResult = data;
    drawBoard();
    fc.sync();

    root.querySelector("#xau-mx-tf").textContent = tfLabel(state.interval);
    Market.chart(root.querySelector("#xau-trace"), data.frame.prices, price, state.interval);
    const kzEl = root.querySelector("#xau-kz-pill");
    kzEl.textContent = data.killzone.label;
    kzEl.className = `xau-ctx-pill ${data.killzone.isKillzone ? "kz-hot" : ""}`;

    const newsEl = root.querySelector("#xau-news-pill");
    newsEl.textContent = data.news.badge;
    newsEl.title = data.news.badge;
    newsEl.className = `xau-ctx-pill ${data.news.isDanger ? "news-danger" : data.news.unavailable ? "news-warn" : ""}`;

    const srcIcon = (src) => (String(src || "").startsWith("⚡") ? "" : String(src || "").startsWith("🌐") ? " 🌐" : " 📡");
    const h4Name = root.querySelector("#xau-h4-name");
    h4Name.textContent = `H4${srcIcon(data.mtf.h4Source)}`;
    h4Name.title = `Nguồn nến H4: ${data.mtf.h4Source || "--"}`;
    const ltfName = root.querySelector("#xau-ltf-name");
    ltfName.textContent = `${tfLabel(state.interval)}${srcIcon(data.feedSource)}`;
    ltfName.title = `Nguồn nến ${tfLabel(state.interval)}: ${data.feedSource || "--"}`;

    const dirCls = (d, bias) => (d ? (d === "UP" ? "bull" : d === "DOWN" ? "bear" : "flat") : bias === "BULLISH" ? "bull" : "bear");
    const h4El = root.querySelector("#xau-h4-bias");
    h4El.textContent = data.mtf.h4Short || data.mtf.h4Label;
    h4El.title = data.mtf.paH4Label || data.mtf.h4Label;
    h4El.className = "tf-val " + dirCls(data.mtf.h4Dir, data.mtf.h4Bias);
    const h1El = root.querySelector("#xau-h1-bias");
    h1El.textContent = data.mtf.h1Short || "--";
    h1El.title = data.mtf.h1Label || "";
    h1El.className = "tf-val " + dirCls(data.mtf.h1Dir || "RANGE");
    root.querySelector("#xau-h1-name").parentElement.style.display = state.interval === "4h" || state.interval === "1h" ? "none" : "";
    const ltfEl = root.querySelector("#xau-ltf-bias");
    ltfEl.textContent = data.mtf.ltfShort || data.mtf.ltfLabel;
    ltfEl.title = data.mtf.paLtfLabel || data.mtf.ltfLabel;
    ltfEl.className = "tf-val " + dirCls(data.mtf.ltfDir, data.mtf.ltfBias);

    // ---- signal card ----
    const card = root.querySelector("#xau-signal-card");
    const isAi = String(data.source || "").startsWith("GEMINI");
    const sigCls = /^BUY/.test(data.signal) ? "buy" : /^SELL/.test(data.signal) ? "sell" : data.signal.toLowerCase();
    card.className = `xau-signal-box ${sigCls}${isAi ? " ai-mode" : ""}`;
    const isPa = String(data.source || "").startsWith("PA");
    const labelMap = {
      BUY: "BUY MARKET",
      SELL: "SELL MARKET",
      BUY_STOP: "BUY STOP",
      SELL_STOP: "SELL STOP",
      BUY_LIMIT: "BUY LIMIT",
      SELL_LIMIT: "SELL LIMIT",
      NEWS_WAIT: "TẠM NGƯNG · TIN ĐỎ",
      WAIT: isPa && !data.pa?.bias ? "CHỜ · H4/H1 lệch pha" : `CHỜ · nghiêng ${data.activeSide === "BUY" ? "MUA" : "BÁN"}`
    };
    root.querySelector("#xau-signal-kicker").textContent = isAi
      ? `✨ GEMINI · ${data.aiModel || ""}`
      : isPa
        ? `PRICE ACTION · ${data.setup.pattern ? data.setup.pattern.name : "chờ mẫu nến"}`
        : "TÍN HIỆU THUẬT TOÁN";
    // Discipline: daily loss limit / one trade at a time (manual Lưu still works)
    const gate = Shared.signalGate(state.journal, data, state.interval.toUpperCase(), { cost: state.cost, maxLossPerDay: state.maxLossDay, oneAtATime: state.oneTrade });
    const gated = gate.blocked && isTradable(data.signal);
    const tracking = gated && gate.code === "TRACKING";
    if (gated && !tracking) card.className = `xau-signal-box wait${isAi ? " ai-mode" : ""}`;
    root.querySelector("#xau-signal-text").textContent = tracking ? labelMap[data.signal] + " · " + gate.status : gated
      ? gate.code === "COST" ? "CHỜ · CHI PHÍ CAO" : gate.code === "DAY_STOP"
        ? "⛔ NGHỈ · đủ lệnh thua hôm nay"
        : gate.code === "HAS_OPEN" ? `ĐANG CÓ LỆNH · bỏ qua ${labelMap[data.signal]}` : "CHỜ TÍN HIỆU MỚI"
      : labelMap[data.signal] || data.signal;
    root.querySelector("#xau-conf-text").textContent = `${data.confidence}/100`;
    root.querySelector("#xau-conf-ring").style.setProperty("--p", String(data.confidence));

    const bull = data.scores?.bull ?? 0;
    const bear = data.scores?.bear ?? 0;
    root.querySelector("#xau-score-bull").textContent = fmt(bull, 1);
    root.querySelector("#xau-score-bear").textContent = fmt(bear, 1);
    const tot = Math.max(0.1, bull + bear);
    root.querySelector("#xau-sm-bull").style.width = `${(bull / tot) * 100}%`;
    root.querySelector("#xau-sm-bear").style.width = `${(bear / tot) * 100}%`;

    root.querySelector("#xau-poi-status").textContent = data.smc.poiStatus;
    const btNote = BACKTEST_NOTES[state.interval];
    root.querySelector("#xau-reasons-list").innerHTML = (gated ? [gate.reason, ...(data.reasons || [])] : data.reasons || [])
      .map((r) => `<li>${escapeHtml(r)}</li>`)
      .concat(btNote ? [`<li class="xau-bt-note">${escapeHtml(btNote)}</li>`] : [])
      .join("");
    if (!isAi) setAiNote("");

    const visionBox = root.querySelector("#xau-vision-preview");
    if (isAi && data.usedVisionImage && state.lastScreenshotUrl) {
      root.querySelector("#xau-vision-thumb").src = state.lastScreenshotUrl;
      visionBox.classList.add("show");
    } else {
      visionBox.classList.remove("show");
    }

    // ---- levels ----
    const { entry, sl, tp1, tp2, pips } = data.setup;
    const tradable = isTradable(data.signal) && (!gated || tracking);
    const fold = root.querySelector("#xau-levels-fold");
    const foldKey = state.interval + (tradable ? data.signal : "WAIT");
    if (fold.dataset.key !== foldKey) {
      fold.dataset.key = foldKey;
      fold.open = tradable;
      root.querySelector("#xau-levels-title").textContent = tradable ? "Giá vào và mục tiêu" : "Mức tham khảo";
    }
    const isStop = data.signal.endsWith("_STOP");
    const tp2Pips = Math.round(Math.abs(tp2 - entry) * 10);
    root.querySelector(".xau-levels").classList.toggle("muted", !tradable);
    root.querySelector("#xau-entry-label").textContent = isStop
      ? `Entry · ${data.activeSide} STOP (hủy sau 2 nến)`
      : tradable
        ? "Entry · market"
        : "Entry · tham khảo";
    root.querySelector("#xau-entry").textContent = fmt(entry);
    root.querySelector("#xau-sl").innerHTML = `${fmt(sl)} <small>−${pips}p · $${fmt(data.setup.slUsd, 1)}</small>`;
    root.querySelector("#xau-tp1-rr").textContent = Shared.rrText(entry, sl, tp1);
    root.querySelector("#xau-tp2-rr").textContent = Shared.rrText(entry, sl, tp2);
    root.querySelector("#xau-tp1").innerHTML = `${fmt(tp1)} <small>+${Math.round(Math.abs(tp1 - entry) * 10)}p</small>`;
    root.querySelector("#xau-tp2").innerHTML = `${fmt(tp2)} <small>+${tp2Pips}p</small>`;

    root.querySelector("#xau-sync-badge").textContent = `${data.feedSource} · ${isAi ? "Gemini" : "nến đóng · quét mỗi giây"}`;
    root.querySelector("#xau-time-badge").textContent = new Date().toLocaleTimeString("vi-VN");

    updateLotUI();
    renderLimitPlans(data);
    renderDetail(data);

    if (tradable && !gated && data.confidence >= 66) {
      if (maybeTriggerAlert(`${data.signal}_${state.interval}_${Math.round(entry)}`, data.activeSide === "BUY" ? "bull" : "bear")) {
        zaloAutoSend(signalText(data));
      }
    }
    if (state.autoLogJournal && !gated) {
      recordSignalToJournal(data, false);
    }
  }

  // ---- pending orders at support / resistance ----
  function renderLimitPlans(data) {
    const list = root.querySelector("#xau-limit-list");
    const plans = data.limitPlans || [];
    root.querySelector("#xau-limit-bt").textContent = LIMIT_BT_NOTES[state.interval] || LIMIT_BT_NOTES.default;
    if (!plans.length) {
      list.innerHTML = `<div class="xau-empty">Chưa có vùng hỗ trợ / kháng cự phù hợp trong tầm 0.3-5 ATR.</div>`;
      return;
    }
    const gradeTxt = { A: "Hạng A · thuận H4 + khung", B: "Hạng B · chỉ thuận H4", C: "Hạng C · ngược H4" };
    const html = plans
      .map((p, i) => {
        const z = p.zone;
        const buy = p.side === "BUY";
        return `
        <div class="xau-limit-card ${buy ? "buy" : "sell"} grade-${p.grade}" data-idx="${i}">
          <div class="lc-head">
            <span class="lc-side">${buy ? "BUY LIMIT" : "SELL LIMIT"}</span>
            <span class="lc-grade g-${p.grade}">${gradeTxt[p.grade]}</span>
            <span class="lc-dist" data-entry="${p.entry}">—</span>
          </div>
          <div class="lc-zone">${buy ? "Hỗ trợ" : "Kháng cự"} ${fmt(z.low, 1)}-${fmt(z.high, 1)} <span class="lc-stars">${stars(z.stars)}</span>
            <div class="lc-src">${escapeHtml(z.labels.join(" · "))}${z.touches ? ` · ${z.touches} lần bật lại` : ""}</div>
          </div>
          <div class="lc-grid">
            <div><span>Entry</span><b>${fmt(p.entry)}</b></div>
            <div><span>SL</span><b class="neg">${fmt(p.sl)}</b><small>−${p.pips}p</small></div>
            <div><span>TP1 ${Shared.rrText(p.entry, p.sl, p.tp1)}</span><b class="pos">${fmt(p.tp1)}</b><small>+${Math.round(Math.abs(p.tp1 - p.entry) * 10)}p</small></div>
            <div><span>TP2 ${Shared.rrText(p.entry, p.sl, p.tp2)}</span><b class="pos">${fmt(p.tp2)}</b><small>+${Math.round(Math.abs(p.tp2 - p.entry) * 10)}p</small></div>
          </div>
          <ul class="lc-notes">${p.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>
          <div class="lc-foot">
            <span>Hiệu lực ~${p.validHours}h · ${escapeHtml(p.invalidation)} · 2 lệnh × ${lotFor(p.slUsd)} lot</span>
            <span class="lc-btns">
              <button class="lc-save" data-idx="${i}" title="Lưu lệnh chờ vào Thống kê để tự theo dõi khớp / TP / SL">Lưu</button>
              <button class="lc-copy" data-idx="${i}" title="Copy thông số lệnh chờ">Copy</button>
              <button class="lc-zalo" data-idx="${i}" title="Gửi lệnh chờ qua Zalo">Zalo</button>
            </span>
          </div>
        </div>`;
      })
      .join("");
    if (list._html !== html || !list.querySelector(".lc-dist")) {
      list.innerHTML = html;
      list._html = html;
    }
    updateLimitDistances(state.livePrice);
  }

  function updateLimitDistances(price) {
    if (!price) return;
    const atr = state.lastResult?.mtf?.ltfAtr || 5;
    root.querySelectorAll(".lc-dist").forEach((el) => {
      const entry = Number(el.dataset.entry);
      const plan = state.lastResult?.limitPlans?.find((p) => p.entry === entry);
      const allowed = !Shared.watchOnly(plan,state.interval) && !Shared.costBlocked(plan || {}, state.cost) && aligned(state.lastResult) && Market.usable(plan, price);
      const saved = plan && Shared.hasOpenLimitPlan(state.journal, plan, state.interval);
      el.closest(".xau-limit-card").querySelectorAll("button").forEach((b) => {
        b.disabled = !allowed || (saved && b.classList.contains("lc-save"));
        if (b.classList.contains("lc-save")) b.textContent = saved ? "Đã lưu" : "Lưu";
      });
      if (!allowed) { el.textContent = Shared.watchOnly(plan,state.interval) ? "Chỉ theo dõi" : plan?.touched ? "Đã chạm" : "Tạm dừng"; return; }
      const d = Math.abs(price - entry);
      el.textContent = d < 0.15 * atr ? "⚡ đang chạm" : `cách $${d.toFixed(1)}`;
      el.classList.toggle("near", d < 0.5 * atr);
    });
    for (const p of state.lastResult?.limitPlans || []) {
      if (Shared.watchOnly(p,state.interval) || Shared.costBlocked(p, state.cost) || !aligned(state.lastResult) || !Market.usable(p, price) || Shared.hasOpenLimitPlan(state.journal, p, state.interval)) continue;
      if (p.grade !== "C" && Math.abs(price - p.entry) < 0.15 * atr) {
        if (maybeTriggerAlert(`LIMIT_${p.side}_${p.entry.toFixed(1)}`, p.side === "BUY" ? "bull" : "bear")) {
          zaloAutoSend(`⚡ Giá chạm vùng ${p.side === "BUY" ? "hỗ trợ" : "kháng cự"}: chờ mẫu nến ${p.side === "BUY" ? "tăng" : "giảm"} đóng cửa rồi mới vào (app sẽ báo ${p.side} STOP)\n${limitText(p)}`);
        }
      }
    }
  }

  // Lot of each half of the position
  function lotFor(slUsd) {
    return Shared.splitLots(state.capital, state.riskPct, slUsd).each.toFixed(2);
  }

  // ---- message text (Copy / Zalo) ----
  function signalText(data) {
    if (!aligned(data) || Shared.costBlocked(data.setup, state.cost)) return "Tạm dừng · kiểm tra dữ liệu và chi phí khứ hồi";
    const { activeSide, signal, setup, mtf, killzone, source } = data;
    const tradable = isTradable(signal);
    const isStop = signal.endsWith("_STOP");
    const extra = [];
    if (setup.pattern) extra.push(`Mẫu nến: ${setup.pattern.name}`);
    if (isStop) extra.push(`Chỉ khớp khi giá phá ${activeSide === "BUY" ? "đỉnh" : "đáy"} nến tín hiệu · hủy nếu 2 nến không khớp`);
    return Shared.orderText({
      side: activeSide,
      kind: isStop ? "STOP" : tradable ? "MARKET" : "(CHỜ XÁC NHẬN)",
      tf: tfLabel(state.interval),
      entry: setup.entry,
      sl: setup.sl,
      tp1: setup.tp1,
      tp2: setup.tp2,
      pips: setup.pips,
      lots: Shared.splitLots(state.capital, state.riskPct, setup.slUsd),
      head: `${data.confidence}/100`,
      extra: [
        ...extra,
        `H4 ${mtf.h4Short || mtf.h4Label}${mtf.h1Short ? ` · H1 ${mtf.h1Short}` : ""} · ${tfLabel(state.interval)} ${mtf.ltfShort || mtf.ltfLabel}`,
        `${killzone.label} · ${String(source).startsWith("GEMINI") ? "AI" : String(source).startsWith("PA") ? "Price Action" : "SMC"}`
      ]
    });
  }

  function limitText(p) {
    const z = p.zone;
    return Shared.orderText({
      side: p.side,
      kind: "LIMIT",
      tf: tfLabel(state.interval),
      entry: p.entry,
      sl: p.sl,
      tp1: p.tp1,
      tp2: p.tp2,
      pips: p.pips,
      lots: Shared.splitLots(state.capital, state.riskPct, p.slUsd),
      head: `Hạng ${p.grade}`,
      extra: [`Vùng ${p.side === "BUY" ? "hỗ trợ" : "kháng cự"} ${fmt(z.low, 1)}-${fmt(z.high, 1)} (${z.labels.join(", ")})`, `Hiệu lực ~${p.validHours}h · ${p.invalidation}`]
    });
  }

  // ---- Zalo (Bot API through the service worker) ----
  function zaloSend(text, extra = {}) {
    return new Promise((resolve, reject) => {
      if (!chrome?.runtime?.id) return reject(new Error("Extension vừa cập nhật: F5 lại trang"));
      chrome.runtime.sendMessage({ type: "ZALO_SEND", text, ...extra }, (res) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        res?.ok ? resolve(res.data) : reject(new Error(res?.error || "Không gửi được"));
      });
    });
  }

  function zaloAutoSend(text) {
    if (!state.zaloAuto || !state.zaloToken || !state.zaloChatId) return;
    zaloSend(text).catch((err) => setAiNote(`Gửi Zalo thất bại: ${err.message}`, "error"));
  }

  // Manual send: the bot if it is set up, otherwise copy + open Zalo Web to paste
  async function shareToZalo(text, btn) {
    const label = btn.textContent;
    const done = (t) => {
      btn.textContent = t;
      setTimeout(() => (btn.textContent = label), 1600);
    };
    if (state.zaloToken && state.zaloChatId) {
      btn.textContent = "…";
      try {
        await zaloSend(text);
        done("✓ Đã gửi");
      } catch (err) {
        done("Lỗi");
        setAiNote(err.message, "error");
      }
      return;
    }
    await navigator.clipboard.writeText(text).catch(() => {});
    window.open("https://chat.zalo.me/", "_blank", "noopener");
    done("Đã copy");
    setAiNote("Đã copy kèo và mở Zalo Web: chọn cuộc trò chuyện rồi dán (Ctrl+V). Muốn gửi tự động, cài Zalo Bot trong ⚙.", "info");
  }

  root.querySelector("#xau-limit-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || !state.lastResult) return;
    const plan = state.lastResult.limitPlans?.[Number(btn.dataset.idx)];
    if (!plan) return;
    if (Shared.watchOnly(plan,state.interval) || Shared.costBlocked(plan, state.cost) || !aligned(state.lastResult) || plan.tf !== state.interval || !Market.usable(plan, state.livePrice)) {
      setAiNote("Vùng đã chạm, hết hạn hoặc mất đồng bộ.", "info");
      runAlgoAnalysis(true);
      return;
    }
    if (btn.classList.contains("lc-save")) {
      btn.textContent = recordLimitPlan(plan) ? "✓ Đã lưu" : "Đã có";
      updateLimitDistances(state.livePrice);
    } else if (btn.classList.contains("lc-copy")) {
      navigator.clipboard.writeText(limitText(plan)).then(() => {
        btn.textContent = "OK!";
        setTimeout(() => (btn.textContent = "Copy"), 1100);
      });
    } else if (btn.classList.contains("lc-zalo")) {
      shareToZalo(limitText(plan), btn);
    }
  });

  // ---- detailed analysis tab ----
  function renderDetail(data) {
    const a = data.analysis;
    if (!a) return;
    root.querySelector("#xau-verdict").innerHTML = `<b>Kết luận:</b> ${escapeHtml(a.verdict)}`;

    // Ladder: resistances (far → near), price, supports (near → far)
    const lv = data.levels || { supports: [], resistances: [] };
    const row = (z, kind) => `
      <div class="ld-row ${kind}">
        <span class="ld-range">${fmt(z.low, 1)}-${fmt(z.high, 1)}</span>
        <span class="ld-stars">${stars(z.stars)}</span>
        <span class="ld-src" title="${escapeHtml(z.labels.join(" · "))}">${escapeHtml(z.labels.slice(0, 2).join(" · "))}</span>
        <span class="ld-dist">${kind === "inside" ? "tại đây" : `${kind === "res" ? "+" : "−"}${fmt(z.dist, 1)}`}</span>
      </div>`;
    const res = lv.resistances.slice(0, 4).reverse().map((z) => row(z, "res")).join("");
    const sup = lv.supports.slice(0, 4).map((z) => row(z, "sup")).join("");
    const inside = lv.inside ? row(lv.inside, "inside") : "";
    root.querySelector("#xau-ladder").innerHTML =
      (res || `<div class="xau-empty">Không có kháng cự gần</div>`) +
      `<div class="ld-price"><span>Giá hiện tại</span><b>${fmt(data.livePrice)}</b></div>` +
      inside +
      (sup || `<div class="xau-empty">Không có hỗ trợ gần</div>`);

    root.querySelector("#xau-scenarios").innerHTML = a.scenarios
      .map((sc) => `<div class="xau-scenario ${sc.tone}"><b>${escapeHtml(sc.title)}</b><p>${escapeHtml(sc.text)}</p></div>`)
      .join("");

    root.querySelector("#xau-detail-sections").innerHTML = a.sections
      .map(
        (sec) => `
        <div class="xau-section-title"><span>${escapeHtml(sec.title)}</span></div>
        <div class="xau-kv">${sec.items
          .map((it) => `<div class="kv-row${toneCls(it.tone)}"><span class="kv-k">${escapeHtml(it.k)}</span><span class="kv-v">${escapeHtml(it.v)}</span></div>`)
          .join("")}</div>`
      )
      .join("");

    const sc = a.score;
    root.querySelector("#xau-score-rule").textContent =
      sc.mode === "pa"
        ? "vào lệnh khi H4 + H1 cùng chiều, có mẫu nến tại vùng giá, SL ≤ $10"
        : `vào lệnh khi ≥ ${sc.threshold} điểm và chênh ≥ ${sc.minGap}, thuận H4`;
    const part = (p) => `<div class="sp-row ${p.side === "BUY" ? "buy" : "sell"}"><span>${escapeHtml(p.label)}</span><b>${p.side === "BUY" ? "+" : "−"}${fmt(p.pts, 1)}</b></div>`;
    root.querySelector("#xau-score-parts").innerHTML =
      `<div class="sp-col"><div class="sp-head buy">Phe MUA · ${fmt(sc.bull, 1)}</div>${sc.parts.filter((p) => p.side === "BUY").map(part).join("") || '<div class="xau-empty">--</div>'}</div>` +
      `<div class="sp-col"><div class="sp-head sell">Phe BÁN · ${fmt(sc.bear, 1)}</div>${sc.parts.filter((p) => p.side === "SELL").map(part).join("") || '<div class="xau-empty">--</div>'}</div>`;

    root.querySelector("#xau-bull-ob").textContent = formatZone(data.smc.nearestBullOB);
    root.querySelector("#xau-bear-ob").textContent = formatZone(data.smc.nearestBearOB);
    root.querySelector("#xau-bull-fvg").textContent = formatZone(data.smc.nearestBullFVG);
    root.querySelector("#xau-bear-fvg").textContent = formatZone(data.smc.nearestBearFVG);
    root.querySelector("#xau-asian-hl").textContent = data.asianRange ? `${data.asianRange.low.toFixed(0)}-${data.asianRange.high.toFixed(0)}` : "--";
    const swEl = root.querySelector("#xau-sweep-lbl");
    swEl.textContent = data.sweep?.label || "--";
    swEl.className = data.sweep?.scoreSide === "BUY" ? "smc-bull" : data.sweep?.scoreSide === "SELL" ? "smc-bear" : "smc-neutral";
  }

  // ==================== ACTIONS: ALGO SCAN & GEMINI VISION ====================
  function freshWsCandles(tf) {
    const entry = state.wsCandlesByTf[tf];
    if (!entry) return null;
    const maxAge = WS_MAX_AGE_MS[tf] || WS_MAX_AGE_MS.default;
    return Date.now() - entry.receivedAt < maxAge ? entry : null;
  }

  function buildPayload(extra = {}) {
    const live = state.livePrice || extractDomLiveXauPrice();
    const ltfWs = freshWsCandles(state.interval);
    const h4Ws = freshWsCandles("4h");
    const h1Ws = state.interval === "1h" || state.interval === "4h" ? null : freshWsCandles("1h");
    return {
      interval: state.interval,
      tvLivePrice: live,
      slMultiplier: state.slMultiplier,
      paOpts: {requireSmc: state.paSmc}, useSmcFilter: state.useSmcFilter,
      useNewsFilter: state.useNewsFilter,
      twelveDataKey: state.twelveDataKey,
      wsCandles: ltfWs?.candles || null,
      wsCandlesAt: ltfWs?.receivedAt || null,
      wsH4Candles: h4Ws?.candles || null,
      wsH4CandlesAt: h4Ws?.receivedAt || null,
      wsH1Candles: h1Ws?.candles || null,
      wsH1CandlesAt: h1Ws?.receivedAt || null,
      ...extra
    };
  }

  let analysisInFlight = false;
  let analysisStartedAt = 0;
  let scanSequence = 0;
  function runAlgoAnalysis(manual = false) {
    if (!manual && root.style.display === "none") return;
    if (!manual && Date.now() < state.aiLockUntil && aligned(state.lastResult)) return;
    state.aiLockUntil = 0;
    if (manual) state.aiLockUntil = 0;
    // Automatic scans run every few seconds: never stack them (a stuck one is dropped after 15 s)
    if (!manual && analysisInFlight && Date.now() - analysisStartedAt < 15000) return;
    analysisInFlight = true;
    analysisStartedAt = Date.now();
    const sequence = ++scanSequence;
    const revision = timeframeRevision;

    const btn = root.querySelector("#xau-refresh-btn");
    if (manual) {
      btn.disabled = true;
      btn.textContent = "Quét...";
    }

    safeSendMessage({ type: "ANALYZE_XAUUSD", payload: buildPayload() }, (res) => {
      if (sequence !== scanSequence) return;
      analysisInFlight = false;
      btn.disabled = false;
      btn.textContent = "Quét";
      if (revision !== timeframeRevision || Date.now() < state.aiLockUntil) return;
      if (!res || !res.ok) {
        setAiNote(`Lỗi dữ liệu: ${res?.error || "không nhận được phản hồi từ extension (thử F5 trang)"}`, "error");
        if (!state.lastResult) root.querySelector("#xau-signal-text").textContent = "Lỗi kết nối dữ liệu";
        return;
      }
      renderAnalysis(res.data);
    });
  }

  // Composites TradingView's chart canvases (candles, drawings, axes) into one JPEG.
  // Needs no permission and never includes the HUD.
  function captureChartFromCanvases() {
    try {
      const container =
        document.querySelector(".chart-container") || document.querySelector(".layout__area--center");
      if (!container) return null;
      const base = container.getBoundingClientRect();
      if (base.width < 100 || base.height < 100) return null;
      const dpr = window.devicePixelRatio || 1;
      const out = document.createElement("canvas");
      out.width = Math.round(base.width * dpr);
      out.height = Math.round(base.height * dpr);
      const ctx = out.getContext("2d");

      let bg = "";
      for (let el = container; el && !bg; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor;
        if (c && c !== "transparent" && !c.endsWith(", 0)")) bg = c;
      }
      ctx.fillStyle = bg || "#131722";
      ctx.fillRect(0, 0, out.width, out.height);

      let drawn = 0;
      for (const c of container.querySelectorAll("canvas")) {
        const r = c.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || c.width === 0 || c.height === 0) continue;
        ctx.drawImage(c, (r.left - base.left) * dpr, (r.top - base.top) * dpr, r.width * dpr, r.height * dpr);
        drawn++;
      }
      if (drawn === 0) return null;
      return out.toDataURL("image/jpeg", 0.86);
    } catch (_) {
      return null; // e.g. a tainted canvas
    }
  }

  async function captureChartCleanly() {
    const prevVisibility = root.style.visibility;
    root.style.visibility = "hidden";
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 50));
    try {
      return await new Promise((resolve) => {
        safeSendMessage({ type: "CAPTURE_TAB" }, (res) => {
          if (!res || !res.ok) resolve(null);
          else resolve(res.dataUrl);
        });
      });
    } finally {
      root.style.visibility = prevVisibility || "visible";
    }
  }

  async function runGeminiVisionAnalysis() {
    if (!state.geminiApiKey) {
      switchTab("settings");
      root.querySelector("#xau-gemini-key").focus();
      return;
    }

    const aiBtn = root.querySelector("#xau-vision-btn");
    aiBtn.disabled = true;
    aiBtn.textContent = "📸 Chụp chart...";
    setAiNote("");

    const revision = timeframeRevision;
    const screenshotDataUrl = captureChartFromCanvases() || (await captureChartCleanly());
    if (revision !== timeframeRevision) {
      aiBtn.disabled = false;
      aiBtn.textContent = "AI";
      return;
    }
    state.lastScreenshotUrl = screenshotDataUrl;
    aiBtn.textContent = "✨ AI đọc...";

    safeSendMessage(
      {
        type: "ANALYZE_GEMINI_VISION",
        payload: buildPayload({
          apiKey: state.geminiApiKey,
          model: state.geminiModel,
          screenshotDataUrl,
          historyForecast: fc.context()
        })
      },
      (res) => {
        aiBtn.disabled = false;
        aiBtn.textContent = "AI";
        if (revision !== timeframeRevision) return;
        if (res?.ok && !aligned(res.data)) return setAiNote("Dữ liệu đã đổi, bỏ qua kết quả AI cũ.", "info");
        if (!res || !res.ok) {
          // Keep the algorithm's analysis on screen; only report the AI failure
          setAiNote(`⚠ ${res?.error || "Lỗi gọi Gemini"}`, "error");
          return;
        }
        state.aiLockUntil = Date.now() + 120000;
        renderAnalysis(res.data);
        if (res.data.aiModelReplaced && res.data.aiModel !== state.geminiModel) {
          state.geminiModel = res.data.aiModel;
          root.querySelector("#xau-gemini-model").value = res.data.aiModel;
        }
        setAiNote(
          res.data.aiModelReplaced
            ? `Model "${res.data.aiModelReplaced}" đã bị Google ngừng: tự chuyển sang ${res.data.aiModel} và đã lưu lại.`
            : res.data.aiModelBusy
            ? `Model ${res.data.aiModelBusy} đang quá tải: lần này dùng ${res.data.aiModel}. Kết quả AI giữ trong 2 phút.`
            : `Kết quả AI giữ trong 2 phút, sau đó thuật toán chạy lại. Bấm Quét để quay lại ngay.`,
          "info"
        );
      }
    );
  }

  // ==================== EVENT LISTENERS ====================
  root.querySelector("#xau-sound-btn").addEventListener("click", (e) => {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem("xau_v3_sound", String(state.soundEnabled));
    e.currentTarget.textContent = state.soundEnabled ? "🔔" : "🔕";
    if (state.soundEnabled) playChime("bull");
  });

  root.querySelector("#xau-auto-tf").addEventListener("click", () => {
    state.autoSyncTf = !state.autoSyncTf;
    localStorage.setItem("xau_v3_autotf", String(state.autoSyncTf));
    updateTfActiveUI();
    if (state.autoSyncTf) syncToolbarIntervalIfNeeded();
  });

  root.querySelectorAll(".xau-tf-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.autoSyncTf = false;
      localStorage.setItem("xau_v3_autotf", "false");
      state.interval = btn.dataset.tf;
      localStorage.setItem("xau_v3_tf", state.interval);
      updateTfActiveUI();
      runAlgoAnalysis(true);
    });
  });

  slSelect.addEventListener("change", (e) => {
    state.slMultiplier = parseFloat(e.target.value);
    localStorage.setItem("xau_v3_sl", String(state.slMultiplier));
    runAlgoAnalysis(true);
  });

  root.querySelector("#xau-cap-input").addEventListener("input", (e) => {
    state.capital = Math.max(0, parseFloat(e.target.value) || 0);
    localStorage.setItem("xau_v3_cap", String(state.capital));
    updateLotUI();
  });

  root.querySelector("#xau-risk-input").addEventListener("input", (e) => {
    state.riskPct = Math.max(0, parseFloat(e.target.value) || 0);
    localStorage.setItem("xau_v3_risk", String(state.riskPct));
    updateLotUI();
  });

  root.querySelector("#xau-refresh-btn").addEventListener("click", () => runAlgoAnalysis(true));
  root.querySelector("#xau-vision-btn").addEventListener("click", runGeminiVisionAnalysis);

  root.querySelector("#xau-log-btn").addEventListener("click", () => {
    if (!state.lastResult) return;
    const ok = recordSignalToJournal(state.lastResult, true);
    const btn = root.querySelector("#xau-log-btn");
    btn.textContent = ok ? "Đã lưu!" : "Đã có";
    setTimeout(() => (btn.textContent = "Lưu"), 1200);
  });

  root.querySelector("#xau-clear-journal").addEventListener("click", () => {
    state.journal = [];
    persistJournal();
  });

  root.querySelector("#xau-save-settings").addEventListener("click", () => {
    const cost = root.querySelector("#xau-cost").valueAsNumber;
    if (!Number.isFinite(cost) || cost < 0) return root.querySelector("#xau-cost").reportValidity();
    state.cost = cost;
    localStorage.setItem("xau_cost_usd", String(cost));
    state.geminiApiKey = root.querySelector("#xau-gemini-key").value.trim();
    state.geminiModel = root.querySelector("#xau-gemini-model").value.trim();
    state.twelveDataKey = root.querySelector("#xau-td-key").value.trim();
    state.paSmc = root.querySelector("#xau-pa-smc").checked;
    localStorage.setItem("xau_pa_smc",String(state.paSmc));
    state.useSmcFilter = root.querySelector("#xau-chk-smc").checked;
    state.useNewsFilter = root.querySelector("#xau-chk-news").checked;
    state.autoLogJournal = root.querySelector("#xau-chk-autolog").checked;
    state.oneTrade = root.querySelector("#xau-chk-one").checked;
    state.maxLossDay = Math.max(0, Math.min(10, Math.round(Number(root.querySelector("#xau-maxloss").value) || 0)));
    localStorage.setItem("xau_v3_one", String(state.oneTrade));
    localStorage.setItem("xau_v3_maxloss", String(state.maxLossDay));
    renderJournalUI();
    state.zaloToken = root.querySelector("#xau-zalo-token").value.trim();
    state.zaloChatId = root.querySelector("#xau-zalo-chat").value.trim();
    state.zaloAuto = root.querySelector("#xau-chk-zalo").checked;

    localStorage.setItem("xau_v3_smc", String(state.useSmcFilter));
    localStorage.setItem("xau_v3_news", String(state.useNewsFilter));
    localStorage.setItem("xau_v3_autolog", String(state.autoLogJournal));

    if (chrome?.runtime?.id) {
      chrome.storage.local.set(
        {
          geminiApiKey: state.geminiApiKey,
          geminiModel: state.geminiModel,
          twelveDataKey: state.twelveDataKey,
          zaloToken: state.zaloToken,
          zaloChatId: state.zaloChatId,
          zaloAuto: state.zaloAuto
        },
        () => {
          const btn = root.querySelector("#xau-save-settings");
          btn.textContent = "Đã lưu thành công!";
          setTimeout(() => {
            btn.textContent = "Lưu cấu hình";
            switchTab("analysis");
            runAlgoAnalysis(true);
          }, 700);
        }
      );
    }
  });

  root.querySelector("#xau-copy-btn").addEventListener("click", () => {
    if (!state.lastResult) return;
    navigator.clipboard.writeText(signalText(state.lastResult)).then(() => {
      const copyBtn = root.querySelector("#xau-copy-btn");
      copyBtn.textContent = "OK!";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1100);
    });
  });

  root.querySelector("#xau-zalo-btn").addEventListener("click", (e) => {
    if (state.lastResult) shareToZalo(signalText(state.lastResult), e.currentTarget);
  });

  root.querySelector("#xau-zalo-find").addEventListener("click", () => {
    const status = root.querySelector("#xau-zalo-status");
    const token = root.querySelector("#xau-zalo-token").value.trim();
    status.textContent = "Đang tìm tin nhắn gửi tới bot…";
    chrome.runtime.sendMessage({ type: "ZALO_FIND_CHATS", token }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        status.textContent = res?.error || chrome.runtime.lastError?.message || "Không lấy được";
        return;
      }
      const chats = res.data || [];
      if (!chats.length) {
        status.textContent = "Chưa thấy tin nào. Mở Zalo, nhắn 1 tin cho bot (vd: hi) rồi bấm lại.";
        return;
      }
      root.querySelector("#xau-zalo-chat").value = chats[0].id;
      status.textContent = `Đã lấy chat ID của ${chats[0].name || "bạn"}. Bấm "Gửi thử" rồi "Lưu cấu hình".`;
    });
  });

  root.querySelector("#xau-zalo-test").addEventListener("click", () => {
    const status = root.querySelector("#xau-zalo-status");
    const token = root.querySelector("#xau-zalo-token").value.trim();
    const chatId = root.querySelector("#xau-zalo-chat").value.trim();
    status.textContent = "Đang gửi…";
    zaloSend("✅ XAU Pro đã kết nối Zalo. Kèo và cảnh báo sẽ được gửi vào đây.", { token, chatId })
      .then(() => (status.textContent = "Đã gửi! Kiểm tra Zalo, rồi bấm Lưu cấu hình."))
      .catch((err) => (status.textContent = err.message));
  });

  root.querySelector("#xau-min-btn").addEventListener("click", () => {
    root.classList.toggle("xau-minimized");
  });

  function setPanelVisible(show) {
    const wasShown = root.style.display !== "none";
    root.style.display = show ? "block" : "none";
    syncAuxFeed();
    if (show && !wasShown) runAlgoAnalysis(true);
  }

  root.querySelector("#xau-close-btn").addEventListener("click", () => {
    state.userClosed = true;
    setPanelVisible(false);
  });

  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === "TOGGLE_PANEL") {
        const willShow = root.style.display === "none";
        state.userClosed = !willShow;
        setPanelVisible(willShow);
      }
    });
  } catch (_) {}

  // TradingView is a single-page app: entering /chart from the home page (or leaving it)
  // does not reload the content script, so follow the URL ourselves.
  let lastPath = window.location.pathname;
  setInterval(() => {
    if (window.location.pathname === lastPath) return;
    lastPath = window.location.pathname;
    if (isChartPath()) {
      if (!state.userClosed) setPanelVisible(true);
    } else {
      setPanelVisible(false);
    }
  }, 1000);

  // ==================== FEED HEALTH ====================
  // Warn when the real-time stream silently stops (TradingView protocol change, sleep, network)
  function evaluateFeedHealth(now = Date.now()) {
    if (!Shared.isGoldMarketOpen(now)) {
      return { level: "closed", text: "💤 Thị trường vàng đang đóng cửa (giá đứng yên là bình thường)" };
    }
    if (!state.lastWsTickAt) {
      return now - pageLoadedAt > 20000
        ? { level: "warn", text: "⚠️ Chưa bắt được luồng giá WebSocket. Nhấn F5 tải lại trang." }
        : { level: "ok", text: "" };
    }
    const ageSec = Math.round((now - state.lastWsTickAt) / 1000);
    if (ageSec > 45) {
      return { level: "warn", text: `⚠️ Mất luồng giá real-time ${ageSec}s. Nhấn F5 nếu không tự phục hồi.` };
    }
    if (state.auxStatus.startsWith("lỗi")) {
      return { level: "info", text: `ℹ️ Luồng phụ H4 ${state.auxStatus}. Đang dùng nguồn dự phòng.` };
    }
    return { level: "ok", text: "" };
  }

  function renderFeedHealth() {
    if (root.style.display === "none") return;
    const health = evaluateFeedHealth();
    const el = root.querySelector("#xau-feed-warn");
    el.textContent = health.text;
    el.className = `xau-feed-warn ${health.level}`;
    root.querySelector(".xau-dot").className = `xau-dot ${health.level}`;
  }
  setInterval(() => {
    if (root.style.display === "none") return;
    renderFeedHealth();
    const age = state.lastQuoteAt ? Math.floor((Date.now() - state.lastQuoteAt) / 1000) : null;
    root.querySelector("#xau-age").textContent = !Shared.isGoldMarketOpen() ? "Đóng cửa" : age === null ? "Kết nối" :
      (fresh() ? (Date.now() - state.lastWsTickAt < 3000 ? "WS" : "DOM") : "Trễ") + " · " + age + "s";
  }, 1000);

  // Viewport-Clamped Dragging HUD
  const handle = root.querySelector("#xau-drag-handle");
  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener("mousedown", (e) => {
    if (e.target.tagName === "BUTTON") return;
    isDragging = true;
    const rect = root.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
  });

  document.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    const maxLeft = Math.max(0, window.innerWidth - 110);
    const maxTop = Math.max(0, window.innerHeight - 44);
    root.style.right = "auto";
    root.style.left = `${Math.min(maxLeft, Math.max(0, e.clientX - offsetX))}px`;
    root.style.top = `${Math.min(maxTop, Math.max(0, e.clientY - offsetY))}px`;
  });

  document.addEventListener("mouseup", () => {
    isDragging = false;
  });

  if (isChartPath()) {
    const initialDomPrice = extractDomLiveXauPrice();
    if (initialDomPrice) onRealTimeTick(initialDomPrice);
    syncToolbarIntervalIfNeeded();
    runAlgoAnalysis(true);
  }
  // Re-analyse every 1.5 s from the live WebSocket candles (levels, distances, the forming bar).
  // Signals still come from CLOSED bars only (anti-repaint); the price ticker updates on every tick.
  // Skipped while the tab is not visible; scans once when it comes back.
  pollTimer = setInterval(() => {
    if (!document.hidden && isChartPath() && root.style.display !== "none") {
      if (!aligned(state.lastResult)) showPending();
      runAlgoAnalysis(false);
    }
  }, ANALYSIS_INTERVAL_MS);
  // Quiet market: TradingView may send no quote for a few seconds. Read the price shown on the
  // page every second so the ticker and the trade tracker never sit on an old price.
  setInterval(() => {
    if (document.hidden || !isChartPath() || Date.now() - state.lastWsTickAt < 1500) return;
    const p = extractDomLiveXauPrice();
    if (p && p !== state.livePrice) onRealTimeTick(p);
  }, 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) runAlgoAnalysis(false);
  });
})();
