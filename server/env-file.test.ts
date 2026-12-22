import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { describe, expect, it } from "vitest";
import { formatEnvValue, setEnvValue } from "./env-file.js";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hacc-env-")), ".env");
const read = (f: string) => dotenv.parse(fs.readFileSync(f, "utf8"));

describe("env file writer", () => {
  it("creates the file when missing", () => {
    const f = tmp();
    expect(setEnvValue(f, "HACC_ALLOWED_PROJECT_ROOTS", "E:\\Project\\New folder\\app")).toBe(true);
    expect(read(f).HACC_ALLOWED_PROJECT_ROOTS).toBe("E:\\Project\\New folder\\app");
  });
  it("replaces the key (even with spaces around =) and keeps other lines, comments and CRLF", () => {
    const f = tmp();
    fs.writeFileSync(f, "# keep me\r\nHACC_PORT=4317\r\nHACC_ALLOWED_PROJECT_ROOTS= E:\\old\r\nOPENAI_API_KEY=sk-1\r\n");
    setEnvValue(f, "HACC_ALLOWED_PROJECT_ROOTS", "E:\\old;E:\\new dir");
    const text = fs.readFileSync(f, "utf8");
    expect(text).toContain("# keep me\r\n");
    expect(text.match(/HACC_ALLOWED_PROJECT_ROOTS/g)).toHaveLength(1);
    expect(read(f)).toMatchObject({ HACC_PORT: "4317", OPENAI_API_KEY: "sk-1", HACC_ALLOWED_PROJECT_ROOTS: "E:\\old;E:\\new dir" });
  });
  it("round-trips awkward values through dotenv without expanding backslashes", () => {
    for (const v of ["E:\\new\\notes", " leading", "a #hash", "has \"dq\""]) {
      const f = tmp();
      setEnvValue(f, "K", v);
      expect(read(f).K).toBe(v);
    }
    expect(formatEnvValue("both ' and \"")).toBeNull();
    expect(formatEnvValue("multi\nline")).toBeNull();
  });
});
