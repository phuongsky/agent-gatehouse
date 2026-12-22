import path from "node:path";
import { describe, expect, it } from "vitest";
import { isPathInside, assertSafeRelativePath } from "./security.js";

const root = path.resolve("projects");

describe("path safety helpers", () => {
  it("accepts a child path", () => {
    expect(isPathInside(root, path.join(root, "demo"))).toBe(true);
  });
  it("rejects a sibling-prefix path", () => {
    expect(isPathInside(root, `${root}-evil${path.sep}demo`)).toBe(false);
  });
  it("rejects traversal", () => {
    expect(() => assertSafeRelativePath("../secret.txt")).toThrow();
  });
  it("accepts a relative file", () => {
    expect(assertSafeRelativePath("src/App.tsx")).toBe("src/App.tsx");
  });
});

import { isCrossSiteRequest } from "./security.js";
describe("cross-site guard", () => {
  it("flags only cross-site fetches", () => {
    expect(isCrossSiteRequest({ "sec-fetch-site": "cross-site" })).toBe(true);
    for (const v of ["same-origin", "same-site", "none", undefined]) expect(isCrossSiteRequest({ "sec-fetch-site": v })).toBe(false);
  });
});
