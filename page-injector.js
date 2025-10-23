// page-injector.js
(function () {
  function findDislikeIn(obj, path = []) {
    if (!obj || typeof obj !== "object") return null;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      const key = String(k).toLowerCase();
      if (
        key.includes("dislike") &&
        (typeof v === "number" || typeof v === "string")
      ) {
        // try to parse
        const n = Number(v);
        if (!Number.isNaN(n)) return n;
      }
      // nested
      if (v && typeof v === "object") {
        const r = findDislikeIn(v, path.concat(k));
        if (r !== null) return r;
      }
    }
    return null;
  }

  function tryExtract() {
    try {
      // common global objects where YouTube may embed player response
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
    } catch (e) {
      // ignore
    }
    return { found: false };
  }

  // listen for requests from content script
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

  // auto-send once when loaded so content-script can pick up quickly
  window.postMessage(
    {
      source: "MY_RYD_PAGE_INJECTOR",
      type: "AUTO_EXTRACT",
      payload: tryExtract(),
    },
    "*"
  );
})();
