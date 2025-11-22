export type OsType = "windows" | "mac" | "linux";

export interface ExtensionOptions {
  os: OsType;
  referer: string;
  includeHeadersInFfmpeg: boolean;
  defaultOutputName: string;
  ignorePatterns: string[];
}

export const DEFAULT_OPTIONS: ExtensionOptions = {
  os: "windows",
  referer: "https://opal.openu.ac.il/",
  includeHeadersInFfmpeg: true,
  defaultOutputName: "output",
  ignorePatterns: [
    "chunklist",
    "media_",
    "segment",
    "index_",
    "prog_index",
    "audio",
    "subtitles"
  ]
};


export type DownloadState = {
  id: number;
  url: string;
  filename?: string;
  state: "pending" | "in_progress" | "complete" | "interrupted";
  bytesReceived?: number;
  totalBytes?: number;
};

export const loadOptions = async (): Promise<ExtensionOptions> => {
  const res = await chrome.storage.sync.get("options");
  const stored = res.options as Partial<ExtensionOptions> | undefined;
  return { ...DEFAULT_OPTIONS, ...(stored ?? {}) };
};

export const saveOptions = async (opts: ExtensionOptions): Promise<void> => {
  await chrome.storage.sync.set({ options: opts });
};

export const shouldIgnoreUrl = (url: string, options: ExtensionOptions): boolean => {
  let path = url;
  try {
    const u = new URL(url);
    path = u.pathname; // only inspect the path, not query string
  } catch {
    // if URL parsing fails, fall back to the raw string
  }

  const lower = path.toLowerCase();
  return options.ignorePatterns.some(
    (pattern) => pattern && lower.includes(pattern.toLowerCase())
  );
};
export const buildFfmpegCommand = (
  url: string,
  options: ExtensionOptions
): string => {
  const { os, referer, includeHeadersInFfmpeg, defaultOutputName } = options;

  const base = ["ffmpeg"];

  if (includeHeadersInFfmpeg) {
    base.push(
      '-user_agent "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"'
    );
    base.push(`-headers "Referer: ${referer}"`);
  }

  base.push(`-i "${url}"`);

  const filename =
    defaultOutputName && defaultOutputName.trim().length > 0
      ? `${defaultOutputName}.mp4`
      : "output.mp4";

  base.push(`-c copy "${filename}"`);

  // Right now OS templates are identical; you can diverge later if needed
  switch (os) {
    case "windows":
    case "mac":
    case "linux":
    default:
      return base.join(" ");
  }
};
export const formatBytes = (bytes?: number): string => {
  if (bytes === undefined || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(1)} ${sizes[i]}`;
};

export const formatDownloadStatus = (state: DownloadState): string => {
  switch (state.state) {
    case "in_progress":
      if (
        state.bytesReceived !== undefined &&
        state.totalBytes &&
        state.totalBytes > 0
      ) {
        const pct = (state.bytesReceived / state.totalBytes) * 100;
        return `Downloading… ${pct.toFixed(0)}% (${formatBytes(
          state.bytesReceived
        )} / ${formatBytes(state.totalBytes)})`;
      }
      return "Downloading…";
    case "complete":
      return "Completed";
    case "interrupted":
      return "Failed";
    case "pending":
    default:
      return "Pending…";
  }
};

export const parseHlsMediaPlaylist = (playlistText: string, playlistUrl: string): string[] => {
  const lines = playlistText.split(/\r?\n/);
  const base = new URL(playlistUrl);
  const segments: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    try {
      const url = new URL(trimmed, base);
      segments.push(url.href);
    } catch {
      // ignore malformed lines
    }
  }

  return segments;
};

export type VariantStream = {
  url: string;
  bandwidth?: number;
  width?: number;
  height?: number;
};

export const isMasterPlaylist = (text: string): boolean => {
  return text.includes("#EXT-X-STREAM-INF");
};

export const parseMasterPlaylist = (
  playlistText: string,
  playlistUrl: string
): VariantStream[] => {
  const lines = playlistText.split(/\r?\n/);
  const base = new URL(playlistUrl);
  const variants: VariantStream[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF")) continue;

    let bandwidth: number | undefined;
    let width: number | undefined;
    let height: number | undefined;

    const attrsPart = line.split(":", 2)[1];
    if (attrsPart) {
      const parts = attrsPart.split(",");
      for (const part of parts) {
        const [rawKey, rawValue] = part.split("=");
        if (!rawKey || !rawValue) continue;

        const key = rawKey.trim().toUpperCase();
        const value = rawValue.trim();

        if (key === "BANDWIDTH") {
          const num = parseInt(value, 10);
          if (!Number.isNaN(num)) bandwidth = num;
        } else if (key === "RESOLUTION") {
          const [wStr, hStr] = value.split("x");
          const w = parseInt(wStr, 10);
          const h = parseInt(hStr, 10);
          if (!Number.isNaN(w)) width = w;
          if (!Number.isNaN(h)) height = h;
        }
      }
    }

    // Next non-empty, non-comment line is the variant URL
    let j = i + 1;
    while (
      j < lines.length &&
      (lines[j].trim() === "" || lines[j].trim().startsWith("#"))
    ) {
      j++;
    }

    if (j < lines.length) {
      const uri = lines[j].trim();
      try {
        const abs = new URL(uri, base).href;
        variants.push({ url: abs, bandwidth, width, height });
      } catch {
        // ignore bad URLs
      }
    }
  }

  return variants;
};


export const isComplexVariantUrl = (url: string): boolean => {
  const lower = url.toLowerCase();
  return (
    lower.includes("cfvod.kaltura.com") ||
    lower.includes("cdnapisec.kaltura.com") ||
    lower.includes("/enc/hls/")
  );
};

export const isComplexStreamUrl = (url: string): boolean => {
  let host = "";
  let path = "";

  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase();
    path = u.pathname.toLowerCase();
  } catch {
    const lower = url.toLowerCase();
    host = lower;
    path = lower;
  }

  // Be intentionally conservative: if it looks like Kaltura HLS or enc,
  // treat it as "complex".
  if (host.includes("kaltura.com")) return true;
  if (path.includes("/enc/hls/")) return true;

  // You can add more heuristics later, e.g. drm, widevine, fairplay keywords.
  // if (path.includes("drm")) return true;

  return false;
};
