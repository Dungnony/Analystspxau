// Caches the app shell so XAU Pro opens instantly and installs as an app.
// Market data (Binance, TwelveData, Gemini, TradingView) always goes to the network.
const CACHE = "xau-pro-v3.10.2";
const SHELL = [
  "./",
  "index.html",
  "app.js", "btc.html", "btc.js",
  "manifest.webmanifest",
  "lib/shared.js",
  "lib/pa.js",
  "lib/engine.js",
  "lib/market.js",
  "lib/broker.js",
  "lib/demo.js",
  "lib/forecast.js",
  "lib/gemini.js",
  "lib/zalo.js",
  "icons/icon-192.png",
  "icons/icon-512.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first for the app's own files (so updates show up), cache as offline fallback
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow("./")))
  );
});
