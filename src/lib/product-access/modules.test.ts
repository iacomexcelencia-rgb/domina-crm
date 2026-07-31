import { describe, expect, it } from "vitest";

import {
  getLegacyProductUnavailablePayload,
  isLegacyProductAvailable,
  legacyProductUnavailableResponse,
  type LegacyProductModule,
} from "@/lib/product-access/modules";

const modules: LegacyProductModule[] = [
  "broadcasts",
  "automations",
  "flows",
  "agents",
];

describe("legacy product access", () => {
  it.each(modules)("keeps %s disabled by default", (module) => {
    expect(isLegacyProductAvailable(module)).toBe(false);
  });

  it.each(modules)("returns a stable unavailable payload for %s", (module) => {
    expect(getLegacyProductUnavailablePayload(module)).toMatchObject({
      error: "module_unavailable",
      code: "LEGACY_PRODUCT_DISABLED",
      module,
    });
  });

  it("returns a non-cacheable 410 response", async () => {
    const response = legacyProductUnavailableResponse("broadcasts");

    expect(response.status).toBe(410);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      module: "broadcasts",
      label: "Campanhas",
    });
  });
});
