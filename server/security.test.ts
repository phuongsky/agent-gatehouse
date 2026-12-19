import { describe, expect, it } from "vitest";
import { isPathInside, assertSafeRelativePath } from "./security.js";

describe("path safety helpers", () => {
  it("accepts a child path", () => {
    expect(isPathInside("C:\\Projects", "C:\\Projects\\Demo")).toBe(true);
  });
  it("rejects a sibling-prefix path", () => {
    expect(isPathInside("C:\\Projects", "C:\\Projects-Evil\\Demo")).toBe(false);
  });
  it("rejects traversal", () => {
    expect(() => assertSafeRelativePath("../secret.txt")).toThrow();
  });
  it("accepts a relative file", () => {
    expect(assertSafeRelativePath("src/App.tsx")).toBe("src/App.tsx");
  });
});
