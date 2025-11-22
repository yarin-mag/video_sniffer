import {
  buildFfmpegCommand,
  ExtensionOptions,
  isComplexStreamUrl,
  isComplexVariantUrl,
  isMasterPlaylist,
  loadOptions,
  parseHlsMediaPlaylist,
  parseMasterPlaylist,
  shouldIgnoreUrl,
  VariantStream,
} from "./utils";

type VariantInfo = VariantStream & {
  best?: boolean;
};

type VideoGroup = {
  masterUrl: string;
  variants: VariantInfo[];
  isComplex?: boolean;
};

type StreamRow = {
  url: string;
};

type DownloadUiRefs = {
  statusDiv: HTMLDivElement;
  progressFill: HTMLDivElement;
  downloadBtn: HTMLButtonElement;
};

let currentOptions: ExtensionOptions | null = null;

const markBestVariant = (variants: VariantInfo[]): VariantInfo[] => {
  if (!variants.length) return variants;
  let maxIdx = 0;
  for (let i = 1; i < variants.length; i++) {
    const b = variants[i].bandwidth ?? 0;
    const maxB = variants[maxIdx].bandwidth ?? 0;
    if (b > maxB) maxIdx = i;
  }
  variants[maxIdx].best = true;
  return variants;
};

const getCurrentTab = async (): Promise<chrome.tabs.Tab> => {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
};
const sendMessage = <T = any>(msg: any): Promise<T> => {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        resolve(response as T);
      }
    });
  });
};

const getPlaylistMeta = async (url: string): Promise<{ referer?: string }> => {
  return sendMessage<{ referer?: string }>({
    type: "getPlaylistMeta",
    url
  });
};

const fetchFilteredHlsUrls = async (): Promise<string[]> => {
  const tab = await getCurrentTab();
  const res = await sendMessage<{ urls: string[] }>({
    type: "getHlsUrls",
    tabId: tab.id
  });
  const urls = res.urls || [];

  if (!currentOptions) {
    currentOptions = await loadOptions();
  }

  return urls.filter((raw) => {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return false;
    }

    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();

    // filter analytics / jwplayer ping.gif etc.
    if (host.includes("jwpltx.com")) return false;

    // only .m3u8 in the path
    if (!path.endsWith(".m3u8")) return false;

    // apply user ignorePatterns on the path
    if (shouldIgnoreUrl(raw, currentOptions!)) return false;

    return true;
  });
};

const buildGroups = async (urls: string[]): Promise<VideoGroup[]> => {
  const groups: VideoGroup[] = [];
  const usedVariantUrls = new Set<string>();
  const masterUrls = new Set<string>();

  for (const url of urls) {
    let text: string;
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      text = await resp.text();
    } catch {
      continue;
    }

    if (!isMasterPlaylist(text)) continue;

    const rawVariants = parseMasterPlaylist(text, url);
    if (!rawVariants.length) continue;

    const variants = markBestVariant(rawVariants as VariantInfo[]);
    
    const isComplex =
      isComplexStreamUrl(url) ||
      variants.some((v) => isComplexStreamUrl(v.url));

    masterUrls.add(url);
    variants.forEach((v) => usedVariantUrls.add(v.url));
    groups.push({
      masterUrl: url,
      variants,
      isComplex
    });
  }

  for (const url of urls) {
    if (masterUrls.has(url)) continue;
    if (usedVariantUrls.has(url)) continue;
    const isComplex = isComplexVariantUrl(url);

    groups.push({
      masterUrl: url,
      variants: [{ url }],
      isComplex
    });
  }

  return groups;
};

const truncateUrl = (url: string, max = 80): string => {
  if (url.length <= max) return url;
  return url.slice(0, max - 3) + "...";
};

const createVariantLabel = (v: VariantInfo): string => {
  const parts: string[] = [];
  if (v.height) parts.push(`${v.height}p`);
  if (v.bandwidth) parts.push(`${Math.round(v.bandwidth / 1000)} kbps`);
  return parts.length ? parts.join(" • ") : "Unknown quality";
};

const createVariantRow = (variant: VariantInfo, isComplex: boolean): HTMLElement => {
  const row = document.createElement("div");
  row.className = "variant-row";

  const top = document.createElement("div");
  top.className = "variant-top";

  const left = document.createElement("div");
  left.style.display = "flex";
  left.style.alignItems = "center";
  left.style.gap = "4px";

  const labelDiv = document.createElement("div");
  labelDiv.className = "variant-label";
  labelDiv.textContent = createVariantLabel(variant);
  
  left.appendChild(labelDiv);

  if (variant.best) {
    const bestBadge = document.createElement("span");
    bestBadge.className = "badge-best";
    bestBadge.textContent = "BEST";
    left.appendChild(bestBadge);
  }
  
  const actionsDiv = document.createElement("div");
  actionsDiv.className = "actions";

  const copyBtn = document.createElement("button");
  copyBtn.className = "secondary";
  copyBtn.textContent = "Copy ffmpeg";
  copyBtn.onclick = async () => {
    if (!currentOptions) currentOptions = await loadOptions();

    let effectiveOptions = { ...currentOptions! };
    try {
      const meta = await getPlaylistMeta(variant.url);
      if (meta.referer) {
        effectiveOptions.referer = meta.referer;
      }
    } catch {
      // ignore
    }

    const cmd = buildFfmpegCommand(variant.url, effectiveOptions);
    await navigator.clipboard.writeText(cmd);
    copyBtn.textContent = "Copied!";
    setTimeout(() => (copyBtn.textContent = "Copy ffmpeg"), 1500);
  };

  const downloadBtn = document.createElement("button");
  downloadBtn.textContent = isComplex ? "Download (may fail)" : "Download";

  downloadBtn.onclick = async () => {
    const statusDiv = row.querySelector(".status") as HTMLDivElement;
    const progressFill = row.querySelector(".progress-fill") as HTMLDivElement;

    const ui: DownloadUiRefs = {
      statusDiv,
      progressFill,
      downloadBtn
    };

    if (isComplex) {
      statusDiv.textContent =
        "Complex / possibly encrypted stream. Prefer 'Copy ffmpeg' or site player.";
      // If you want to still attempt download, uncomment:
      // await handleHlsDownload(variant.url, ui);
      return;
    }

    await handleHlsDownload(variant.url, ui);
  };

  actionsDiv.appendChild(copyBtn);
  actionsDiv.appendChild(downloadBtn);

  top.appendChild(labelDiv);
  top.appendChild(actionsDiv);

  const urlDiv = document.createElement("div");
  urlDiv.className = "variant-url";
  urlDiv.textContent = truncateUrl(variant.url, 80);
  urlDiv.title = variant.url; // full URL on hover

  const statusDiv = document.createElement("div");
  statusDiv.className = "status";
  statusDiv.textContent = "Not downloading yet";

  const progressBar = document.createElement("div");
  progressBar.className = "progress-bar";
  const progressFill = document.createElement("div");
  progressFill.className = "progress-fill";
  progressBar.appendChild(progressFill);

  row.appendChild(top);
  row.appendChild(urlDiv);
  row.appendChild(statusDiv);
  row.appendChild(progressBar);

  return row;
};

const getHostFromUrl = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

const renderGroups = (groups: VideoGroup[]): void => {
  const list = document.getElementById("list")!;
  list.innerHTML = "";

  if (!groups.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No HLS streams detected yet. Start playing a video.";
    list.appendChild(empty);
    return;
  }

  groups.forEach((group, idx) => {
    const card = document.createElement("div");
    card.className = "video-group";

    const header = document.createElement("div");
    header.className = "group-header";

    const titleDiv = document.createElement("div");
    titleDiv.className = "group-title";
    titleDiv.textContent = `Video ${idx + 1}`;

    const hostDiv = document.createElement("div");
    hostDiv.className = "group-host";
    hostDiv.textContent = getHostFromUrl(group.masterUrl);

    header.appendChild(titleDiv);

    if (group.isComplex) {
      const badge = document.createElement("span");
      badge.className = "badge-complex";
      badge.textContent = "Complex stream";
      header.appendChild(badge);
    }

    header.appendChild(hostDiv);
    card.appendChild(header);

    if (group.isComplex) {
      const warn = document.createElement("div");
      warn.className = "warning";
      warn.textContent =
        "This looks like an encrypted / complex HLS (e.g. Kaltura enc/hls). " +
        "Use 'Copy ffmpeg' or the site player; 'Download' may not be playable.";
      card.appendChild(warn);
    }

    const variantsList = document.createElement("div");
    variantsList.className = "variants-list";

    group.variants.forEach((variant) => {
      const row = createVariantRow(variant, !!group.isComplex);
      variantsList.appendChild(row);
    });

    card.appendChild(variantsList);
    list.appendChild(card);
  });
};

const resolveToMediaPlaylist = async (
  initialUrl: string,
  ui?: DownloadUiRefs
): Promise<{ playlistUrl: string; playlistText: string }> => {
  let currentUrl = initialUrl;

  for (;;) {
    ui && (ui.statusDiv.textContent = "Fetching playlist…");
    const resp = await fetch(currentUrl);
    if (!resp.ok) {
      throw new Error(`Failed to fetch playlist: ${resp.status}`);
    }
    const text = await resp.text();

    if (!isMasterPlaylist(text)) {
      // This is a media playlist
      return { playlistUrl: currentUrl, playlistText: text };
    }

    // Master playlist: pick the best variant (max bandwidth)
    const variants = parseMasterPlaylist(text, currentUrl);
    if (!variants.length) {
      // No variants? just treat as media (fallback)
      return { playlistUrl: currentUrl, playlistText: text };
    }

    // Select variant with max bandwidth, fallback to first
    let selected = variants[0];
    for (const v of variants) {
      if (v.bandwidth !== undefined && (selected.bandwidth ?? 0) < v.bandwidth) {
        selected = v;
      }
    }

    currentUrl = selected.url;
    ui && (ui.statusDiv.textContent = "Following best quality variant…");
    // loop again in case that variant is itself another master
  }
};

// ---------- Core download ----------

const handleHlsDownload = async (playlistUrl: string, ui: DownloadUiRefs): Promise<void> => {
  try {
    if (!currentOptions) {
      currentOptions = await loadOptions();
    }

    ui.downloadBtn.disabled = true;
    ui.downloadBtn.textContent = "Starting…";
    ui.statusDiv.textContent = "Resolving playlist…";
    ui.progressFill.style.width = "0%";

    // 1. Resolve master -> media playlist
    const { playlistUrl: mediaPlaylistUrl, playlistText } = await resolveToMediaPlaylist(
      playlistUrl,
      ui
    );

    // 2. Parse media playlist segments
    const segments = parseHlsMediaPlaylist(playlistText, mediaPlaylistUrl);
    if (!segments.length) {
      throw new Error("No segments found in media playlist.");
    }

    const totalSegments = segments.length;
    ui.statusDiv.textContent = `Found ${totalSegments} segments. Starting download…`;

    const segmentBuffers: Uint8Array[] = [];
    let downloadedBytes = 0;

    // 3. Download segments sequentially
    for (let i = 0; i < segments.length; i++) {
      const segmentUrl = segments[i];
      ui.downloadBtn.textContent = `Downloading… (${i + 1}/${totalSegments})`;
      ui.statusDiv.textContent = `Downloading segment ${i + 1} of ${totalSegments}…`;

      const res = await fetch(segmentUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch segment ${i + 1}: ${res.status}`);
      }
      const arrBuf = await res.arrayBuffer();
      const chunk = new Uint8Array(arrBuf);
      segmentBuffers.push(chunk);
      downloadedBytes += chunk.byteLength;

      const pct = ((i + 1) / totalSegments) * 100;
      ui.progressFill.style.width = `${pct}%`;
    }

    // 4. Concatenate segments
    const merged = new Uint8Array(downloadedBytes);
    let offset = 0;
    for (const chunk of segmentBuffers) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    // 5. Blob -> download
    const blob = new Blob([merged.buffer], { type: "video/mp2t" });

    const baseName =
      currentOptions?.defaultOutputName && currentOptions.defaultOutputName.trim().length > 0
        ? currentOptions.defaultOutputName.trim()
        : "video";

    const filename =
      baseName.endsWith(".ts") || baseName.endsWith(".mp4") ? baseName : `${baseName}.ts`;

    const objectUrl = URL.createObjectURL(blob);

    await new Promise<void>((resolve, reject) => {
      chrome.downloads.download(
        {
          url: objectUrl,
          filename,
          conflictAction: "uniquify",
          saveAs: true
        },
        (downloadId) => {
          if (chrome.runtime.lastError || downloadId === undefined) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        }
      );
    });

    ui.statusDiv.textContent = "Download completed.";
    ui.downloadBtn.textContent = "Download again";
    ui.downloadBtn.disabled = false;
    ui.progressFill.style.width = "100%";
  } catch (err) {
    console.error(err);
    ui.statusDiv.textContent = `Error: ${(err as Error).message}`;
    ui.downloadBtn.textContent = "Retry download";
    ui.downloadBtn.disabled = false;
    ui.progressFill.style.width = "0%";
  }
};

document.addEventListener("DOMContentLoaded", async () => {
  try {
    currentOptions = await loadOptions();
    const urls = await fetchFilteredHlsUrls();
    const groups = await buildGroups(urls);
    renderGroups(groups);
  } catch (e) {
    console.error(e);
    const list = document.getElementById("list")!;
    list.innerHTML = `<div class="empty">Error loading streams.</div>`;
  }
});
