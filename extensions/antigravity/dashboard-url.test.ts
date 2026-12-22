import { describe, expect, it } from "vitest";
import { candidateUrls, isLoopbackHttp, looksLikeDashboard } from "./src/dashboard-url";

describe("dashboard url selection", () => {
  it("orders explicit setting, api base, then vite dev, deduplicated", () => {
    expect(candidateUrls("", "http://127.0.0.1:4317/")).toEqual(["http://127.0.0.1:4317", "http://127.0.0.1:5173"]);
    expect(candidateUrls("http://localhost:9000", "http://127.0.0.1:4317")).toEqual(["http://localhost:9000", "http://127.0.0.1:4317", "http://127.0.0.1:5173"]);
    expect(candidateUrls("http://127.0.0.1:5173", "http://127.0.0.1:4317")).toEqual(["http://127.0.0.1:5173", "http://127.0.0.1:4317"]);
  });
  it("never embeds non-loopback or non-http targets", () => {
    expect(candidateUrls("https://evil.example.com", "javascript:alert(1)")).toEqual(["http://127.0.0.1:5173"]);
    expect(isLoopbackHttp("http://127.0.0.1.evil.com")).toBe(false);
    expect(isLoopbackHttp("file:///etc/passwd")).toBe(false);
  });
  it("recognises the dashboard html", () => {
    expect(looksLikeDashboard('<body><div id="root"></div>')).toBe(true);
    expect(looksLikeDashboard("<h1>Cannot GET /</h1>")).toBe(false);
  });
});
