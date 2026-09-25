import { describe, expect, it } from "vitest";
import { extractDealFinancial } from "./financials";

describe("extractDealFinancial", () => {
  it("normalizes the one-to-one PostgREST object", () => {
    expect(
      extractDealFinancial({ value: 7990, currency: "BRL" }),
    ).toEqual({ value: 7990, currency: "BRL" });
  });

  it("normalizes array and missing relations", () => {
    expect(
      extractDealFinancial([{ value: 1990, currency: "BRL" }]),
    ).toEqual({ value: 1990, currency: "BRL" });
    expect(extractDealFinancial([])).toBeNull();
    expect(extractDealFinancial(null)).toBeNull();
  });
});
