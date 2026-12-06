import { describe, expect, it } from "vitest";
import { mediaPlatform, previewUrl, thumbUrl } from "./media";

describe("picture addresses", () => {
  it("use the tidings scheme where the webview takes it", () => {
    expect(thumbUrl("abc", 1700000000, "scheme")).toBe("tidings://thumb/abc?v=1700000000");
    expect(previewUrl("abc", 5, "scheme")).toBe("tidings://preview/abc?v=5");
  });

  it("use http://tidings.localhost on Windows", () => {
    expect(thumbUrl("abc", 7, "windows")).toBe("http://tidings.localhost/thumb/abc?v=7");
    expect(previewUrl("abc", 7, "windows")).toBe("http://tidings.localhost/preview/abc?v=7");
  });

  it("escape an id that is not plain", () => {
    expect(thumbUrl("a b/c", 0, "scheme")).toBe("tidings://thumb/a%20b%2Fc?v=0");
  });

  it("tell Windows from other systems by the user agent", () => {
    expect(mediaPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131")).toBe("windows");
    expect(mediaPlatform("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605")).toBe("scheme");
  });
});
