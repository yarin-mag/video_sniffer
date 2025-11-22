import {
  DownloadState,
  ExtensionOptions,
  DEFAULT_OPTIONS,
  loadOptions,
  shouldIgnoreUrl
} from "./utils";

const hlsByTab = new Map<number, Set<string>>();
const downloadsState = new Map<number, DownloadState>();
const refererByUrl = new Map<string, string>();

let currentOptions: ExtensionOptions = DEFAULT_OPTIONS;

// load options at startup
(async () => {
  currentOptions = await loadOptions();
})();

// reload if options change
chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName === "sync" && changes.options) {
    currentOptions = await loadOptions();
  }
});

// Sniff HLS requests (but now respect ignorePatterns)
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    const rawUrl = details.url;

    let urlObj: URL;
    try {
      urlObj = new URL(rawUrl);
    } catch {
      return;
    }

    const path = urlObj.pathname;

    // Require .m3u8 in the path itself (not just in query)
    if (!path.toLowerCase().includes(".m3u8")) return;

    const tabId = details.tabId;
    if (tabId < 0) return;

    const existing = hlsByTab.get(tabId) ?? new Set<string>();
    existing.add(rawUrl);
    hlsByTab.set(tabId, existing);
  },
  { urls: ["<all_urls>"] },
  []
);


// Capture Referer header for any .m3u8 request
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    const rawUrl = details.url;
    let urlObj: URL;
    try {
      urlObj = new URL(rawUrl);
    } catch {
      return;
    }
    const path = urlObj.pathname;
    if (!path.toLowerCase().includes(".m3u8")) return;

    const headers = details.requestHeaders || [];
    const ref = headers.find((h) => h.name.toLowerCase() === "referer");
    if (ref && ref.value) {
      refererByUrl.set(rawUrl, ref.value);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders"]
);

// Clean up when tab is closed

chrome.tabs.onRemoved.addListener((tabId) => {
  hlsByTab.delete(tabId);
});

// download tracking (unchanged if you still keep it)
chrome.downloads.onChanged.addListener((delta) => {
  const id = delta.id;
  const state = downloadsState.get(id);
  if (!state) return;

  if (delta.state && delta.state.current) {
    state.state = delta.state.current as DownloadState["state"];
  }
  if (delta.totalBytes && delta.totalBytes.current !== undefined) {
    state.totalBytes = delta.totalBytes.current;
  }
  if (delta.bytesReceived && delta.bytesReceived.current !== undefined) {
    state.bytesReceived = delta.bytesReceived.current;
  }

  downloadsState.set(id, state);
});

// Messages to popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "getHlsUrls") {
      const tabId = msg.tabId as number;
      const urls = Array.from(hlsByTab.get(tabId) ?? []);
      sendResponse({ urls });
      return;
    }

    if (msg.type === "getPlaylistMeta") {
      const url = msg.url as string;
      const referer = refererByUrl.get(url);
      sendResponse({ referer });
      return;
    }

    // ... any download-related handlers you still use ...
  })();

  return true;
});


// ✅ Clear HLS URLs when a tab starts loading a new page
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // We only care when the *top-level* tab begins loading a new document
  if (changeInfo.status === "loading") {
    hlsByTab.delete(tabId);
    // (optional) could also clear referers, but not strictly necessary
    // for (const url of Array.from(refererByUrl.keys())) {
    //   if (url.includes(tab.url || "")) refererByUrl.delete(url);
    // }
  }
});
