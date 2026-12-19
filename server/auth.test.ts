import { describe, expect, it } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { getToken, requireToken } from "./auth.js";

type FakeRes = Response & { statusCode: number; body: unknown };

const fakeRes = (): FakeRes => ({
  statusCode: 200,
  body: undefined,
  status(this: FakeRes, c: number) { this.statusCode = c; return this; },
  json(this: FakeRes, b: unknown) { this.body = b; return this; }
}) as unknown as FakeRes;

const next = (): NextFunction & { called: boolean } => {
  const f = (() => { f.called = true; }) as NextFunction & { called: boolean };
  f.called = false;
  return f;
};
const fakeReq = (token?: string) =>
  ({ headers: token ? { "x-hacc-token": token } : {} }) as unknown as Request;

describe("requireToken", () => {
  it("rejects a missing token with 401", () => {
    const res = fakeRes();
    const n = next();
    requireToken(fakeReq(), res, n);
    expect(res.statusCode).toBe(401);
    expect(n.called).toBe(false);
  });
  it("rejects a wrong token of equal length", () => {
    const res = fakeRes();
    const n = next();
    requireToken(fakeReq("f".repeat(64)), res, n);
    expect(res.statusCode).toBe(401);
    expect(n.called).toBe(false);
  });
  it("accepts the current token", () => {
    const res = fakeRes();
    const n = next();
    requireToken(fakeReq(getToken()), res, n);
    expect(n.called).toBe(true);
  });
});