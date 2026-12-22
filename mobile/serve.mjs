#!/usr/bin/env node
/*
 * Serve the phone app on your Wi-Fi so the phone can open it:
 *   node mobile/serve.mjs            (port 8080)
 *   node mobile/serve.mjs 9000
 * Then open the printed http://192.168.x.x:PORT address on the phone (same Wi-Fi).
 * It first copies the shared engine files from the project root into mobile/lib/,
 * so the app always runs the same analysis as the Chrome extension.
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(APP, "..");
const port = Number(process.argv[2] || 8080);

fs.mkdirSync(path.join(APP, "lib"), { recursive: true });
for (const f of ["shared.js", "pa.js", "engine.js", "forecast.js", "gemini.js", "zalo.js", "config.local.js"]) {
  if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(APP, "lib", f)); // config.local.js is optional
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".json": "application/json"
};

http
  .createServer(async (req, res) => {
    // XAU/USD spot quote for the price calibration (the source sends no CORS headers)
    if (req.url === "/api/spot") {
      try {
        const r = await fetch("https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD", { signal: AbortSignal.timeout(8000) });
        const body = await r.text();
        res.writeHead(r.status, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(body);
      } catch (_) {
        res.writeHead(502);
        return res.end();
      }
    }
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(APP, rel);
    if (!file.startsWith(APP) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, "0.0.0.0", () => {
    console.log(`XAU Pro đang chạy. Trên máy tính: http://localhost:${port}`);
    for (const nets of Object.values(os.networkInterfaces())) {
      for (const n of nets || []) {
        if (n.family === "IPv4" && !n.internal) console.log(`Trên điện thoại (cùng Wi-Fi): http://${n.address}:${port}`);
      }
    }
    console.log("Nhấn Ctrl+C để dừng.");
  });
