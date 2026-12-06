// Addresses of pictures served by the shell's `tidings://` protocol. Nothing
// else in the page builds one: a component asks here, so no component cares
// which form the platform needs.

/**
 * How the webview reaches a custom scheme: WebView2 on Windows addresses it
 * as `http://tidings.localhost/…`; WebKitGTK takes `tidings://…` as it is.
 */
export type MediaPlatform = "windows" | "scheme";

/** The platform form for this webview, read from its user agent. */
export function mediaPlatform(userAgent: string = globalThis.navigator?.userAgent ?? ""): MediaPlatform {
  return /\bWindows\b/.test(userAgent) ? "windows" : "scheme";
}

function address(kind: "thumb" | "preview", id: string, modified: number, platform: MediaPlatform): string {
  const base = platform === "windows" ? "http://tidings.localhost/" : "tidings://";
  // The shell ignores the query; it only makes the webview drop a copy it
  // keeps for a year when the photo's file has changed.
  return `${base}${kind}/${encodeURIComponent(id)}?v=${modified}`;
}

/** A photo's thumbnail, for the library's tiles. `modified` is the file's time. */
export function thumbUrl(id: string, modified: number, platform: MediaPlatform = mediaPlatform()): string {
  return address("thumb", id, modified, platform);
}

/** A photo's larger preview, for the stage. `modified` is the file's time. */
export function previewUrl(id: string, modified: number, platform: MediaPlatform = mediaPlatform()): string {
  return address("preview", id, modified, platform);
}
