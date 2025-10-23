// content-script.js
const API_BASE = "https://returnyoutubedislikeapi.com"; // chỉnh trong code nếu cần
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h

function log(...a) {
  /* console.log('[MYRYD]', ...a); */
}

// get video id
function getVideoId() {
  try {
    const u = new URL(location.href);
    return u.searchParams.get("v");
  } catch (e) {
    return null;
  }
}

// format numbers
function fmt(n) {
  if (n === null || n === undefined) return "--";
  //return Number(n).toLocaleString();
  return formatNumber(Number(n));
}
function formatNumber(num) {
  if (num >= 1_000_000_000)
    return (num / 1_000_000_000).toFixed(1).replace(".", ",") + " Ty";
  if (num >= 1_000_000)
    return (num / 1_000_000).toFixed(1).replace(".", ",") + " Tr";
  if (num >= 1_000) return (num / 1_000).toFixed(1).replace(".", ",") + " N";
  return num.toString();
}

// function createBadge() {
//   const el = document.createElement("div");
//   el.className = "myryd-dislike-badge";
//   el.innerHTML = `<span class="myryd-icon">👎</span><span class="myryd-count">—</span><span class="myryd-source" style="display:none;margin-left:6px;font-size:11px;color:var(--yt-spec-text-secondary)">[?]</span>`;
//   return el;
// }
function createBadge() {
  const badge = document.createElement("span");
  badge.className = "myryd-dislike-badge";
  badge.style.display = "inline-flex";
  badge.style.alignItems = "center";
  badge.style.gap = "6px";
  badge.style.fontSize = "14px";
  badge.innerHTML = `
    <span class="myryd-icon">👎</span>
    <span class="myryd-count">—</span>
    <span class="myryd-source" style="color: var(--yt-spec-text-secondary); font-size: 12px;"></span>
  `;
  return badge;
}

/**
 * Tháng 10/2025
 * @param {*} badgeEl
 * @returns
 */
async function placeBadge(badge, retries = 20) {
  for (let i = 0; i < retries; i++) {
    const titleContainer = document.querySelector(
      "#title.style-scope.ytd-watch-metadata"
    );
    const titleH1 = titleContainer?.querySelector("h1");

    if (titleContainer && titleH1) {
      // Tạo wrapper nếu chưa có
      let wrapper = titleContainer.querySelector(".myryd-wrapper");
      if (!wrapper) {
        wrapper = document.createElement("div");
        wrapper.className = "myryd-wrapper";
        wrapper.style.display = "flex";
        wrapper.style.alignItems = "center";
        wrapper.style.gap = "8px";
        wrapper.style.marginTop = "6px";
        wrapper.style.fontSize = "14px";
        wrapper.style.color = "var(--yt-spec-text-primary)";
        // Chèn wrapper ngay sau tiêu đề
        titleH1.insertAdjacentElement("afterend", wrapper);
      } else {
        wrapper.innerHTML = "";
      }

      // Gắn badge vào wrapper
      wrapper.appendChild(badge);
      return; // ✅ xong
    }

    // Nếu chưa thấy DOM → đợi 250ms rồi thử lại
    await new Promise((r) => setTimeout(r, 250));
  }

  console.warn("placeBadge: title container not found after retries");
}

// read cache from chrome.storage.local
async function readCache(videoId) {
  return new Promise((resolve) => {
    chrome.storage.local.get([`myryd:${videoId}`], (obj) => {
      const v = obj[`myryd:${videoId}`];
      if (!v) return resolve(null);
      if (Date.now() - v.ts > CACHE_TTL_MS) {
        // stale
        chrome.storage.local.remove([`myryd:${videoId}`], () => resolve(null));
      } else resolve(v.data);
    });
  });
}

async function writeCache(videoId, data) {
  const rec = { ts: Date.now(), data };
  const kv = {};
  kv[`myryd:${videoId}`] = rec;
  chrome.storage.local.set(kv);
}

// send message to service worker to fetch API
async function fetchFromApi(videoId) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "FETCH_DISLIKES", videoId }, (resp) => {
      resolve(resp);
    });
  });
}

// ask injected page for any embedded dislike
function askPageForEmbedded() {
  return new Promise((resolve) => {
    function handler(e) {
      if (!e.data || e.data.source !== "MY_RYD_PAGE_INJECTOR") return;
      if (
        e.data.type === "RESPONSE_EXTRACT" ||
        e.data.type === "AUTO_EXTRACT"
      ) {
        window.removeEventListener("message", handler);
        resolve(e.data.payload);
      }
    }
    window.addEventListener("message", handler);
    // send request
    window.postMessage(
      { source: "MY_RYD_PAGE_INJECTOR", type: "REQUEST_EXTRACT" },
      "*"
    );
    // timeout fallback
    setTimeout(() => {
      window.removeEventListener("message", handler);
      resolve({ found: false });
    }, 1200);
  });
}

// inject page-injector.js code into page
function injectPageScript() {
  if (document.getElementById("myryd-injector")) return;
  const s = document.createElement("script");
  s.id = "myryd-injector";
  s.type = "text/javascript";
  s.textContent = `(${injectScriptSource})();`;
  (document.head || document.documentElement).appendChild(s);
  // remove script tag after run to be clean
  setTimeout(() => s.remove(), 2000);
}

// we need the source text of page-injector (because content script cannot import local file easily)
const injectScriptSource = function () {
  // the content is identical to page-injector.js content above, but wrapped
  function findDislikeIn(obj, path = []) {
    if (!obj || typeof obj !== "object") return null;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      const key = String(k).toLowerCase();
      if (
        key.includes("dislike") &&
        (typeof v === "number" || typeof v === "string")
      ) {
        const n = Number(v);
        if (!Number.isNaN(n)) return n;
      }
      if (v && typeof v === "object") {
        const r = findDislikeIn(v, path.concat(k));
        if (r !== null) return r;
      }
    }
    return null;
  }

  function tryExtract() {
    try {
      const candidates = [
        window.ytInitialPlayerResponse,
        window.ytInitialData,
        window.ytcfg && window.ytcfg.data_,
        window.ytplayer &&
          window.ytplayer.config &&
          window.ytplayer.config.args,
      ];
      for (const c of candidates) {
        if (c) {
          const dislike = findDislikeIn(c);
          if (dislike !== null) {
            return { found: true, dislike: dislike, source: "ytInitial*" };
          }
        }
      }
    } catch (e) {}
    return { found: false };
  }

  window.addEventListener("message", (event) => {
    if (!event.data || event.data.source !== "MY_RYD_PAGE_INJECTOR") return;
    if (event.data.type === "REQUEST_EXTRACT") {
      const res = tryExtract();
      window.postMessage(
        {
          source: "MY_RYD_PAGE_INJECTOR",
          type: "RESPONSE_EXTRACT",
          payload: res,
        },
        "*"
      );
    }
  });

  window.postMessage(
    {
      source: "MY_RYD_PAGE_INJECTOR",
      type: "AUTO_EXTRACT",
      payload: tryExtract(),
    },
    "*"
  );
}; // end injectScriptSource

async function waitForDislikeButton(timeout = 12000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    const btn =
      document.querySelector("dislike-button-view-model button") ||
      document.querySelector("#segmented-dislike-button button") ||
      document.querySelector(
        'ytd-toggle-button-renderer[is-icon-button][aria-label*="Dislike"]'
      );
    if (btn) return btn;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

// main update logic
async function updateForVideo(videoId) {
  if (!videoId) return;

  // Đợi YouTube render xong nút 👎
  // const btn = await waitForDislikeButton();
  // if (!btn) {
  //   console.warn("Dislike button not found for", videoId);
  //   return;
  // }

  // Đảm bảo nút chưa có badge hoặc badge bị xóa thì tạo lại
  let badge = document.querySelector(".myryd-dislike-badge");
  if (!badge) {
    badge = createBadge();
    placeBadge(badge);
  }

  const countEl = badge.querySelector(".myryd-count");
  const srcEl = badge.querySelector(".myryd-source");

  // ——— (1) Try cache trước
  const cache = await readCache(videoId);
  if (cache && cache.dislikes != null) {
    countEl.textContent = fmt(cache.dislikes);
    srcEl.style.display = "none";
    return;
  }

  // ——— (2) Try API (RYD hoặc endpoint custom)
  try {
    const apiResp = await fetchFromApi(videoId);
    if (apiResp && apiResp.ok && apiResp.data) {
      const data = apiResp.data;
      let dislikes = data.dislikes ?? data.dislikeCount ?? data.count ?? null;

      if (
        (dislikes === null || dislikes === undefined) &&
        typeof data === "object"
      ) {
        if (data.result && typeof data.result === "object") {
          dislikes = data.result.dislikes ?? data.result.dislikeCount;
        }
      }

      if (dislikes != null) {
        countEl.textContent = fmt(dislikes);
        srcEl.style.display = "none";
        await writeCache(videoId, { dislikes, source: "ryd" });
        return;
      }
    }
  } catch (e) {
    console.warn("API error", e);
  }

  // ——— (3) Try embedded extraction
  try {
    injectPageScript();
    const embedded = await askPageForEmbedded();
    if (embedded && embedded.found && embedded.dislike != null) {
      countEl.textContent = fmt(embedded.dislike);
      srcEl.style.display = "none";
      await writeCache(videoId, {
        dislikes: embedded.dislike,
        source: "embedded",
      });
      return;
    }
  } catch (e) {
    console.warn("Embedded extract failed", e);
  }

  // ——— (4) Nếu tất cả fail
  countEl.textContent = "—";
  srcEl.style.display = "none";
}

// watch single-page navigation
// watch single-page navigation (better)
function watchUrlChange() {
  let currentVideoId = getVideoId();

  async function handleVideoChange() {
    const newId = getVideoId();
    if (!newId || newId === currentVideoId) return;
    currentVideoId = newId;
    await waitForButtons();
    updateForVideo(newId);
  }

  // YouTube internal navigation event (modern)
  window.addEventListener("yt-navigate-finish", handleVideoChange);

  // Fallback: detect manual URL changes (for older UI)
  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      handleVideoChange();
    }
  }).observe(document, { subtree: true, childList: true });
}

function waitForButtons(max = 20) {
  return new Promise((resolve) => {
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (
        document.querySelector("#top-level-buttons-computed") ||
        tries >= max
      ) {
        clearInterval(t);
        resolve();
      }
    }, 300);
  });
}

// start
waitForButtons().then(() => {
  const vid = getVideoId();
  if (vid) updateForVideo(vid);
  watchUrlChange();
});

function getVideoId() {
  try {
    const u = new URL(location.href);
    return u.searchParams.get("v");
  } catch (e) {
    return null;
  }
}

let lastVideoId = null;

const observer = new MutationObserver(() => {
  const videoId = getVideoId();
  if (!videoId || videoId === lastVideoId) return;

  lastVideoId = videoId;
  updateForVideo(videoId);
});

observer.observe(document.body, { childList: true, subtree: true });
