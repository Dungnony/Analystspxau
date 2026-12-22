/**
 * Zalo Bot Platform client (https://bot.zaloplatforms.com): sends signals to the trader's Zalo.
 * The API has no CORS headers, so callers pass a fetch that is allowed to reach it:
 * the extension's service worker (host permission) or the Android app's native bridge.
 */
(function (root) {
  "use strict";

  const API = "https://bot-api.zaloplatforms.com";
  const MAX_TEXT = 2000;

  function friendly(status, data) {
    const code = data?.error_code || status;
    if (code === 401 || code === 403) return "Zalo: Bot Token sai hoặc đã bị đổi. Lấy lại token trong Zalo Bot Manager.";
    if (code === 429) return "Zalo: gửi quá nhanh, thử lại sau ít phút.";
    if (code === 400) return `Zalo: chat ID không hợp lệ (${data?.description || "400"}). Bấm "Lấy chat ID" sau khi nhắn cho bot.`;
    return `Zalo lỗi ${code}: ${data?.description || "không rõ"}`;
  }

  async function call(method, { token, body = {}, fetchImpl = fetch }) {
    const t = String(token || "").trim();
    if (!/^\d+:[\w-]+$/.test(t)) throw new Error("Zalo: Bot Token phải có dạng 123456789:abc...");
    const res = await fetchImpl(`${API}/bot${t}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok || !data || data.ok === false) {
      const err = new Error(friendly(res.status, data));
      err.code = data?.error_code || res.status;
      throw err;
    }
    return data.result;
  }

  async function sendMessage({ token, chatId, text, fetchImpl }) {
    if (!String(chatId || "").trim()) throw new Error('Zalo: chưa có chat ID. Nhắn 1 tin cho bot rồi bấm "Lấy chat ID".');
    return call("sendMessage", { token, fetchImpl, body: { chat_id: String(chatId).trim(), text: String(text).slice(0, MAX_TEXT) } });
  }

  // People who messaged the bot recently: [{ id, name, text }]. Works only while no webhook is set.
  async function findChats({ token, fetchImpl }) {
    let result;
    try {
      result = await call("getUpdates", { token, fetchImpl, body: { timeout: 5 } });
    } catch (e) {
      if (e.code === 408) return []; // long poll ended with no new message
      throw e;
    }
    const list = Array.isArray(result) ? result : result ? [result] : [];
    const seen = new Map();
    for (const u of list) {
      const m = u?.message || u;
      const id = m?.chat?.id;
      if (id && !seen.has(id)) seen.set(id, { id: String(id), name: m.from?.display_name || m.chat?.chat_type || "", text: m.text || "" });
    }
    return Array.from(seen.values());
  }

  const api = { API, sendMessage, findChats, getMe: (o) => call("getMe", o) };
  root.XauZalo = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
