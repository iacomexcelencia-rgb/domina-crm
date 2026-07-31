import { describe, expect, it } from "vitest";

import { hasReachedRadarSearchRateLimit } from "./server";

describe("Radar automatic search rate limit", () => {
  it("allows the first ten searches in the rolling hour", () => {
    expect(hasReachedRadarSearchRateLimit(0)).toBe(false);
    expect(hasReachedRadarSearchRateLimit(9)).toBe(false);
  });

  it("blocks the eleventh search and later attempts", () => {
    expect(hasReachedRadarSearchRateLimit(10)).toBe(true);
    expect(hasReachedRadarSearchRateLimit(12)).toBe(true);
  });
});
