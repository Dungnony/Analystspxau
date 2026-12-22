/*
 * Gemini analysis shared by the extension (background.js) and the phone app (mobile/).
 * Builds the request from the engine snapshot, calls the API and merges the AI answer
 * back into the snapshot with the same safety rules as the algorithm (v3.2).
 */
(function (root) {
  const Engine = root.XauEngine || (typeof require === "function" ? require("./engine.js") : null);

  function parseJsonSafely(rawText) {
    const cleaned = String(rawText || "").replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    return JSON.parse(cleaned);
  }

  function buildRequestBody(ctx, imageDataUrl) {
    const hasImage = typeof imageDataUrl === "string" && imageDataUrl.startsWith("data:image/");
    const tf = ctx.ltfClosed.timeframe;
    const pa = ctx.priceAction;
    const method = pa
      ? `phương pháp PRICE ACTION scalping: phân tích top-down H4 (xu hướng) → H1 (cấu trúc) → ${tf} (điểm vào); xu hướng xác định bằng đỉnh/đáy swing (HH-HL tăng, LH-LL giảm) và EMA20; chỉ vào lệnh khi có mẫu nến đảo chiều/tiếp diễn (pin bar, nhấn chìm, outside bar, đảo chiều 3 nến, phá vỡ nến hẹp NR4/NR7, hồi 3 nến) ĐÃ ĐÓNG tại hỗ trợ/kháng cự, đỉnh/đáy cũ hoặc EMA20, cùng chiều H4 và H1`
      : "phương pháp ICT / Smart Money Concepts (Order Block, FVG, Liquidity Sweep, Asian Range, Killzones)";
    const promptText = `Bạn là chuyên gia giao dịch Vàng (XAUUSD) thực chiến theo ${method}, kết hợp đa khung (H4${pa ? " + H1" : ""} + ${tf}).
${hasImage ? "Tôi đính kèm ẢNH CHỤP biểu đồ hiện tại (hãy quan sát kỹ cấu trúc nến, râu quét thanh khoản, các đường trendline, kênh giá hoặc vùng cản vẽ tay trên ảnh nếu có) CÙNG VỚI" : "Dưới đây là"} dữ liệu số liệu OHLC đã đóng (Anti-Repaint) chính xác:
${JSON.stringify(ctx)}

Yêu cầu phân tích:
1. Đánh giá sự đồng thuận giữa khung lớn H4, khung vào lệnh ${tf}, trạng thái quét thanh khoản (Liquidity Sweep / Asian Range), phiên giao dịch (${ctx.sessionKillzone}) và rủi ro tin tức USD (${ctx.usdRedNews}).
2. Chỉ đề xuất lệnh CÙNG CHIỀU xu hướng H4${pa ? " và H1" : ""}. Nếu isNewsDanger = true và đang sát giờ tin Đỏ USD, trả về "NEWS_WAIT".${pa ? `
   Quản trị rủi ro scalping: SL đặt sau mẫu nến, khoảng cách Entry-SL từ ${pa.rules.minSl} đến ${pa.rules.maxSl} USD (nếu cần xa hơn ${pa.rules.maxSl} USD thì trả về "WAIT"); TP1 = ${pa.rules.tp1R ?? 1}R, TP2 = ${pa.rules.tp2R ?? 2}R và không quá ${pa.rules.maxTp} USD.` : ""}
3. Trả về DUY NHẤT 1 đối tượng JSON hợp lệ theo schema sau (không bọc markdown):
{
  "signal": "BUY" | "SELL" | "WAIT" | "NEWS_WAIT",
  "activeSide": "BUY" | "SELL",
  "confidence": <số nguyên 50-95>,
  "entry": <số thực giá vào lệnh, dùng ${ctx.livePrice}>,
  "sl": ${pa ? `<số thực mức Stop Loss đặt sau đỉnh/đáy mẫu nến tín hiệu, cách entry ${pa.rules.minSl}-${pa.rules.maxSl} USD (ATR ${tf} hiện tại = ${ctx.ltfClosed.atr14} USD)>` : `<số thực mức Stop Loss đặt sau khối OB / râu Liquidity Sweep kèm đệm ATR, cách entry từ 0.8 đến 3 lần ATR ${tf} (ATR hiện tại = ${ctx.ltfClosed.atr14} USD)>`},
  "poiStatus": "<mô tả ngắn gọn trạng thái vùng POI/Trendline dưới 42 ký tự>",
  "reasons": [
    "<Nhận định trực quan từ ảnh biểu đồ / trendline + cấu trúc H4>",
    "<Nhận định vùng OB/FVG & Quét thanh khoản (Sweep/Killzone) trên ${tf}>",
    "<Kế hoạch vào lệnh & quản trị rủi ro cụ thể>"
  ]
}`;

    const parts = [{ text: promptText }];
    if (hasImage) {
      const commaIdx = imageDataUrl.indexOf(",");
      const meta = imageDataUrl.slice(0, commaIdx);
      parts.push({
        inline_data: {
          mime_type: meta.includes("png") ? "image/png" : meta.includes("webp") ? "image/webp" : "image/jpeg",
          data: imageDataUrl.slice(commaIdx + 1)
        }
      });
    }
    return {
      hasImage,
      body: {
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0.2, responseMimeType: "application/json" }
      }
    };
  }

  const API = "https://generativelanguage.googleapis.com/v1beta";
  // Alias Google keeps pointed at its current Flash model (2.5 Flash was closed to new users)
  const DEFAULT_MODEL = "gemini-flash-latest";
  const RETIRED_DEFAULTS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"];

  class GeminiError extends Error {
    constructor(message, status, modelProblem) {
      super(message);
      this.status = status;
      this.modelProblem = modelProblem;
    }
  }

  // fetchImpl(url, options) lets the caller add its own timeout handling
  // An overloaded model can hang for minutes instead of answering 503: give each attempt its
  // own time limit so generate() can move on to another model.
  async function requestModel({ apiKey, model, body, fetchImpl, timeoutMs = 50000 }) {
    // API key goes in a header, not the URL, so it never shows up in logs / history
    let timer;
    const res = await Promise.race([
      fetchImpl(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body)
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new GeminiError(`không trả lời sau ${Math.round(timeoutMs / 1000)}s`, 504, false)), timeoutMs);
      })
    ]).finally(() => clearTimeout(timer));
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) detail = errBody.error.message;
      } catch (_) {}
      const modelProblem =
        res.status === 404 || /no longer available|not found|not supported for generatecontent|deprecated|retired|unsupported model/i.test(detail);
      throw new GeminiError(detail, res.status, modelProblem);
    }
    const json = await res.json();
    const text = (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    if (!text) throw new GeminiError(json?.promptFeedback?.blockReason ? `bị chặn (${json.promptFeedback.blockReason})` : "phản hồi rỗng", 200, false);
    return parseJsonSafely(text);
  }

  // Models this key may call with generateContent, best Flash first
  async function listModels({ apiKey, fetchImpl = fetch }) {
    const res = await fetchImpl(`${API}/models?pageSize=1000`, { headers: { "x-goog-api-key": apiKey } });
    if (!res.ok) return [];
    const json = await res.json();
    return rankModels((json.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, "")));
  }

  function rankModels(names) {
    const score = (n) => {
      if (n === "gemini-flash-latest") return 1000;
      if (n === "gemini-flash-lite-latest") return 990;
      const v = parseFloat((n.match(/^gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
      let s = v * 10;
      if (/preview|exp|-\d{2}-\d{2}|-\d{3}$/.test(n)) s -= 4; // prefer stable names
      if (/lite/.test(n)) s -= 2; // full Flash reads charts better than Lite
      return s;
    };
    return names
      .filter((n) => /^gemini-/.test(n) && /flash/.test(n) && !/image|tts|audio|live|embedding|thinking|computer|robotics|native/.test(n))
      .sort((a, b) => score(b) - score(a));
  }

  function friendlyError(err, model) {
    const st = err.status;
    if (st === 400 && /api key/i.test(err.message)) return "Gemini: API key không hợp lệ. Kiểm tra lại key trong Cấu hình.";
    if (st === 403) return "Gemini: key không có quyền dùng API (403). Tạo key mới tại aistudio.google.com/apikey.";
    if (st === 429) return `Gemini: đã hết lượt miễn phí của model ${model} (429). Đợi 1-2 phút rồi thử lại, hoặc chọn model "lite".`;
    if (st === 504) return `Gemini ${model} ${err.message} (đang quá tải). Thử lại sau ít phút hoặc chọn model "gemini-flash-lite-latest".`;
    if (st >= 500) return `Gemini đang quá tải (${st}). Thử lại sau ít phút.`;
    return `Gemini lỗi (${model}): ${err.message}`;
  }

  /**
   * Calls Gemini; when Google says the model is retired / unknown / closed to this key, it lists
   * the models this key can use and retries with the best Flash one (returns `replaced`: save
   * the new model). When the model is only busy (503 overload, 429 quota, other 5xx), it borrows
   * another Flash model for this one call (returns `busy`: keep the saved model).
   */
  async function generate({ apiKey, model, body, fetchImpl = fetch }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error("Chưa có Gemini API Key. Hãy vào phần Cấu hình để dán Key và bấm Lưu.");
    }
    apiKey = apiKey.trim();
    let wanted = String(model || "").trim();
    if (!wanted || RETIRED_DEFAULTS.includes(wanted)) wanted = DEFAULT_MODEL;
    try {
      return { data: await requestModel({ apiKey, model: wanted, body, fetchImpl }), model: wanted };
    } catch (err) {
      if (!(err instanceof GeminiError)) throw err;
      const busy = err.status === 429 || err.status >= 500;
      if (!err.modelProblem && !busy) throw new Error(friendlyError(err, wanted));
      const tried = new Set([wanted, String(model || "").trim()]);
      const candidates = (await listModels({ apiKey, fetchImpl }).catch(() => [])).filter((m) => !tried.has(m));
      for (const m of candidates.slice(0, 3)) {
        try {
          const data = await requestModel({ apiKey, model: m, body, fetchImpl, timeoutMs: 35000 });
          return busy ? { data, model: m, busy: wanted } : { data, model: m, replaced: wanted };
        } catch (e2) {
          if (!(e2 instanceof GeminiError)) throw e2;
          const e2Busy = e2.status === 429 || e2.status >= 500;
          if (!e2.modelProblem && !e2Busy) throw new Error(friendlyError(e2, m));
        }
      }
      if (busy) throw new Error(friendlyError(err, wanted));
      throw new Error(`Gemini: model "${wanted}" không dùng được với key này và không tìm thấy model Flash thay thế. Chi tiết: ${err.message}`);
    }
  }

  // Kept for callers that only want the parsed answer
  async function callGemini(opts) {
    return (await generate(opts)).data;
  }

  // Merge the AI answer into the engine snapshot, enforcing the v3.2 rules
  function mergeResult(baseData, ai, { model, hasImage, useNewsFilter = true }) {
    const validSignals = ["BUY", "SELL", "BUY_LIMIT", "SELL_LIMIT", "WAIT", "NEWS_WAIT"];
    let signal = validSignals.includes(ai.signal) ? ai.signal : baseData.signal;
    if (useNewsFilter && baseData.news?.isDanger && signal !== "WAIT") signal = "NEWS_WAIT";

    // Same rule as the algorithm: no trade against the H4 bias, no limit orders
    let ruleNote = null;
    const h4Bull = baseData.mtf.h4Bias === "BULLISH";
    const paMode = Boolean(baseData.pa);
    // Price action rules: H4 and H1 must both point the trade's way (same as the engine)
    const trendOk = (buy) => {
      if (!paMode) return buy === h4Bull;
      const want = buy ? "UP" : "DOWN";
      return baseData.mtf.h4Dir === want && (!baseData.mtf.h1Dir || baseData.mtf.h1Dir === want);
    };
    if (["BUY", "SELL", "BUY_LIMIT", "SELL_LIMIT"].includes(signal)) {
      const aiBuy = signal.startsWith("BUY");
      if (!trendOk(aiBuy)) {
        ruleNote = paMode
          ? `Bỏ qua ${signal} của AI: H4/H1 chưa cùng chiều ${aiBuy ? "tăng" : "giảm"}`
          : `Bỏ qua ${signal} của AI: ngược xu hướng H4 (backtest lỗ ở mọi giai đoạn)`;
        signal = "WAIT";
      } else if (signal.endsWith("_LIMIT")) {
        const at = Number(ai.entry) > 1000 ? ` tại ${Number(ai.entry).toFixed(1)}` : "";
        ruleNote = `AI gợi ý ${signal}${at}: xem mục Lệnh chờ (limit) bên dưới để đặt theo vùng`;
        signal = "WAIT";
      }
    }

    let tradable = signal === "BUY" || signal === "SELL";
    const activeSide = tradable ? signal : ai.activeSide === "SELL" ? "SELL" : ai.activeSide === "BUY" ? "BUY" : baseData.activeSide;
    const numEntry = Number(ai.entry);
    const numSl = Number(ai.sl);
    // Market entries are at the live price; a WAIT keeps the engine's reference levels
    const entry = tradable && Number.isFinite(numEntry) && numEntry > 1000 ? numEntry : baseData.livePrice;
    const rawSl = tradable && Number.isFinite(numSl) && numSl > 1000 ? numSl : null;
    let slDist = rawSl
      ? Engine.clampSlDist(Math.abs(entry - rawSl), baseData.mtf.ltfAtr)
      : baseData.setup.slUsd;
    // Scalping: stop kept within $5-10 (wider → no trade), TP2 at most $20
    const scalp = paMode ? (baseData.rawContextForAI?.priceAction?.rules ?? root.XauPA?.RISK ?? { minSl: 5, maxSl: 10, maxTp: 20 }) : null;
    if (scalp && tradable && rawSl) {
      const raw = Math.abs(entry - rawSl);
      if (raw > scalp.maxSl) {
        ruleNote = `Bỏ qua ${signal} của AI: SL cần $${raw.toFixed(1)} > $${scalp.maxSl} (quá rộng cho scalping)`;
        signal = "WAIT";
      }
      slDist = Math.min(scalp.maxSl, Math.max(scalp.minSl, raw));
    }
    const tp2Dist = scalp ? Math.min(scalp.maxTp, (scalp.tp2R || 2) * slDist) : 2 * slDist;
    const tp1Dist = (scalp?.tp1R || 1) * slDist;

    return {
      ...baseData,
      source: hasImage ? `GEMINI_VISION (${model})` : `GEMINI_MTF (${model})`,
      usedVisionImage: hasImage,
      signal,
      activeSide,
      confidence: Math.min(96, Math.max(46, Number(ai.confidence) || baseData.confidence)),
      smc: { ...baseData.smc, poiStatus: ai.poiStatus ? String(ai.poiStatus).slice(0, 60) : baseData.smc.poiStatus },
      setup: {
        entry,
        sl: activeSide === "BUY" ? entry - slDist : entry + slDist,
        tp1: activeSide === "BUY" ? entry + tp1Dist : entry - tp1Dist,
        tp2: activeSide === "BUY" ? entry + tp2Dist : entry - tp2Dist,
        slUsd: slDist,
        pips: Math.round(slDist * 10),
        entryType: "MARKET",
        expiresAt: null,
        pattern: baseData.setup.pattern || null
      },
      reasons: [
        ...(ruleNote ? [ruleNote] : []),
        ...(Array.isArray(ai.reasons) && ai.reasons.length > 0 ? ai.reasons.map((r) => String(r)) : baseData.reasons)
      ].slice(0, 4)
    };
  }

  const api = { parseJsonSafely, buildRequestBody, generate, callGemini, listModels, rankModels, mergeResult, DEFAULT_MODEL };
  root.XauGemini = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
