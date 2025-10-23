// service-worker.js
const DEFAULT_API = "https://returnyoutubedislikeapi.com";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // cache 12h

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => self.clients.claim());

// storage in-memory (simple). We also store in chrome.storage from content script.
const memoryCache = new Map();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "FETCH_DISLIKES") {
    const videoId = msg.videoId;
    const apiBase = (msg.apiBase || DEFAULT_API).replace(/\/$/, "");
    const cacheKey = `ryd:${videoId}`;

    // Check in-memory cache first
    const mem = memoryCache.get(cacheKey);
    if (mem && Date.now() - mem.ts < CACHE_TTL_MS) {
      sendResponse({ ok: true, source: "memory", data: mem.data });
      return true;
    }

    const url = `${apiBase}/votes?videoId=${encodeURIComponent(videoId)}`;

    fetch(url, { method: "GET" })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error("HTTP " + r.status);
        }
        const json = await r.json();
        // save to mem cache
        memoryCache.set(cacheKey, { ts: Date.now(), data: json });
        sendResponse({ ok: true, source: "api", data: json });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err.message || String(err) });
      });

    return true; // indicate async sendResponse
  }
});
