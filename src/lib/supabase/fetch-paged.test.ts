import { describe, expect, it, vi } from "vitest";
import { fetchPagedRows } from "./fetch-paged";

describe("fetchPagedRows", () => {
  it("combines pages until the source returns fewer rows than requested", async () => {
    const source = Array.from({ length: 2_114 }, (_, index) => index);
    const fetchPage = vi.fn(async (from: number, to: number) => ({
      data: source.slice(from, to + 1),
      error: null,
    }));

    const rows = await fetchPagedRows(fetchPage);

    expect(rows).toEqual(source);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage).toHaveBeenNthCalledWith(1, 0, 999);
    expect(fetchPage).toHaveBeenNthCalledWith(2, 1_000, 1_999);
    expect(fetchPage).toHaveBeenNthCalledWith(3, 2_000, 2_999);
  });

  it("stops at the configured maximum", async () => {
    const fetchPage = vi.fn(async (from: number, to: number) => ({
      data: Array.from({ length: to - from + 1 }, (_, index) => from + index),
      error: null,
    }));

    const rows = await fetchPagedRows(fetchPage, {
      pageSize: 1_000,
      maxRows: 10_000,
    });

    expect(rows).toHaveLength(10_000);
    expect(fetchPage).toHaveBeenCalledTimes(10);
    expect(fetchPage).toHaveBeenLastCalledWith(9_000, 9_999);
  });

  it("surfaces a page error", async () => {
    await expect(
      fetchPagedRows(async () => ({
        data: null,
        error: { message: "consulta indisponivel" },
      })),
    ).rejects.toThrow("consulta indisponivel");
  });
});
