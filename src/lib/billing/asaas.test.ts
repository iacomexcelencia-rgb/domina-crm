import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASAAS_PRODUCTS,
  AsaasApiError,
  asaasRequest,
  findOrCreateAsaasCustomer,
  getAsaasProduct,
  isValidWebhookToken,
} from "./asaas";

describe("Asaas billing client", () => {
  beforeEach(() => {
    process.env.ASAAS_API_KEY = "asaas-test-key";
    process.env.ASAAS_API_URL = "https://sandbox.example/v3";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ASAAS_API_KEY;
    delete process.env.ASAAS_API_URL;
  });

  it("keeps the public catalog amounts in cents", () => {
    expect(ASAAS_PRODUCTS.essential.amountCents).toBe(3799);
    expect(ASAAS_PRODUCTS.complete.amountCents).toBe(4799);
    expect(ASAAS_PRODUCTS.radar_100).toMatchObject({
      amountCents: 1990,
      radarCredits: 100,
    });
    expect(ASAAS_PRODUCTS.radar_300).toMatchObject({
      amountCents: 4990,
      radarCredits: 300,
    });
    expect(ASAAS_PRODUCTS.radar_1000).toMatchObject({
      amountCents: 12990,
      radarCredits: 1000,
    });
    expect(getAsaasProduct("unknown")).toBeNull();
  });

  it("authenticates with access_token and identifies the client", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "pay-1" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await asaasRequest("/payments");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://sandbox.example/v3/payments",
      expect.objectContaining({
        headers: expect.objectContaining({
          access_token: "asaas-test-key",
          "content-type": "application/json",
          "user-agent": "DOMINA-CRM/1.0",
        }),
      }),
    );
  });

  it("reuses an Asaas customer by account externalReference", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [{ id: "cus-existing", externalReference: "acct-1" }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const customer = await findOrCreateAsaasCustomer("acct-1", {
      name: "Empresa Teste",
      cpfCnpj: "12345678901",
    });

    expect(customer.id).toBe("cus-existing");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      String((fetchMock.mock.calls as unknown[][])[0]?.[0]),
    ).toContain(
      "externalReference=acct-1",
    );
  });

  it("surfaces official API validation messages without leaking credentials", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            errors: [{ description: "CPF/CNPJ inválido" }],
          }),
          { status: 400 },
        ),
      ),
    );

    await expect(asaasRequest("/customers")).rejects.toMatchObject({
      name: "AsaasApiError",
      status: 400,
      message: "CPF/CNPJ inválido",
    } satisfies Partial<AsaasApiError>);
  });

  it("compares webhook tokens safely", () => {
    expect(isValidWebhookToken("same-secret", "same-secret")).toBe(true);
    expect(isValidWebhookToken("wrong", "same-secret")).toBe(false);
    expect(isValidWebhookToken(null, "same-secret")).toBe(false);
  });
});
