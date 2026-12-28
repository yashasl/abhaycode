import { describe, expect, it } from "vitest";
import { Pace, retryAfterMs } from "../src/site-pace.ts";

const paced = (...times: number[]) => {
  const pace = new Pace({ requestsPerSecond: 2 });
  for (const ms of times) pace.record({ status: 200, ms });
  return pace;
};

describe("keeping a scan gentle", () => {
  it("leaves the normal gap between requests", () => {
    expect(new Pace({ requestsPerSecond: 2 }).waitMs).toBe(500);
    expect(paced(200, 220, 210, 230)).toMatchObject({ waitMs: 500, normalMs: 210, stopReason: undefined });
  });

  it("pauses at twice the normal time and stops at three times", () => {
    expect(paced(200, 200, 200, 420, 420)).toMatchObject({ waitMs: 10_000, stopReason: undefined });
    expect(paced(200, 200, 200, 650, 650).stopReason).toContain("three times slower");
    // One slow answer, or a few milliseconds on a very fast site, is not a sign of trouble.
    expect(paced(200, 200, 200, 5000)).toMatchObject({ waitMs: 500, stopReason: undefined });
    expect(paced(5, 5, 5, 40, 40, 40)).toMatchObject({ waitMs: 500, stopReason: undefined });
  });

  it("honours Retry-After and stops after three busy answers in a row", () => {
    const pace = new Pace({ requestsPerSecond: 2 });
    pace.record({ status: 429, ms: 10, retryAfter: "7" });
    expect(pace.waitMs).toBe(7000);
    pace.record({ status: 503, ms: 10 });
    expect(pace).toMatchObject({ waitMs: 5000, stopReason: undefined });
    pace.record({ status: 200, ms: 10 });
    for (let i = 0; i < 2; i += 1) pace.record({ status: 503, ms: 10 });
    expect(pace.stopReason).toBeUndefined();
    pace.record({ status: 429, ms: 10 });
    expect(pace.stopReason).toContain("three times in a row");
  });

  it("stops when the site asks for a very long pause", () => {
    const pace = new Pace({ requestsPerSecond: 2 });
    pace.record({ status: 503, ms: 10, retryAfter: "3600" });
    expect(pace.stopReason).toContain("long pause");
  });

  it("reads both forms of Retry-After", () => {
    const now = Date.parse("2026-12-27T10:00:00Z");
    expect(retryAfterMs("Sun, 27 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
    expect(retryAfterMs("Sun, 27 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(retryAfterMs("soon", now)).toBeUndefined();
    expect(retryAfterMs(undefined, now)).toBeUndefined();
  });
});
