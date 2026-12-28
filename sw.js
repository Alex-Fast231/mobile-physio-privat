// Mobile Physio Privat – Service Worker (seit 1.1.0): komplette App offline.
// Strategie: Cache zuerst. Updates kommen über eine neue sw.js (andere CACHE-Version):
// der neue Worker lädt alle Dateien frisch vom Server, wartet dann und übernimmt erst,
// wenn in der App "neu laden" getippt wird. Keine Patientendaten im Cache.
//
// WICHTIG bei jeder neuen Version: VERSION und CACHE hochzählen, neue Dateien in DATEIEN.
const VERSION = "1.9.0";
const CACHE = "mpp-v10";
const DATEIEN = [
  "./", "index.html", "manifest.webmanifest",
  "css/app.css", "css/druck.css",
  "js/app.js", "js/krypto.js", "js/speicher.js", "js/preise.js", "js/dokumente.js", "js/unterschrift.js", "js/steuer.js", "js/fahrten.js",
  "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  // cache: "reload" umgeht den HTTP-Cache, damit wirklich die neuen Dateien gespeichert werden
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN.map((u) => new Request(u, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith("mpp-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") { self.skipWaiting(); return; }
  if (e.data && e.data.typ === "status" && e.ports[0]) {
    const port = e.ports[0];
    caches.open(CACHE).then(async (c) => {
      let fehlend = 0;
      for (const u of DATEIEN) if (!(await c.match(u))) fehlend++;
      port.postMessage({ version: VERSION, cache: CACHE, anzahl: DATEIEN.length, fehlend });
    });
  }
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.mode === "navigate") {
    // Start vom Startbildschirm / Neuladen: immer die gespeicherte index.html
    e.respondWith(caches.open(CACHE).then((c) => c.match("index.html")).then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true })).then((r) => r || fetch(req))
  );
});
