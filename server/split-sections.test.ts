import { describe, expect, it } from "vitest";
import { splitSections } from "../src/split-sections.js";

describe("splitSections", () => {
  it("splits on markdown headings", () => {
    const r = splitSections("intro\n## A\nbody a\n## B\nbody b\n### B1\nmore");
    expect(r).toEqual(["## A\nbody a", "## B\nbody b", "### B1\nmore"]);
  });
  it("falls back to numbered points, then paragraphs, then the whole text", () => {
    expect(splitSections("1. first\n detail\n2) second")).toEqual(["1. first\n detail", "2) second"]);
    expect(splitSections("para one\n\npara two")).toEqual(["para one", "para two"]);
    expect(splitSections("single block")).toEqual(["single block"]);
    expect(splitSections("")).toEqual([]);
  });
});
