import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type DbState = {
  duplicate: boolean;
  existingEvent: Record<string, unknown> | null;
  order: Record<string, unknown> | null;
  eventUpdates: Array<Record<string, unknown>>;
  orderUpdates: Array<Record<string, unknown>>;
};

let db: DbState;
const rpcMock = vi.fn();

function makeBuilder(table: string) {
  let operation = "select";
  let payload: Record<string, unknown> = {};
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = vi.fn(chain);
  builder.eq = vi.fn(chain);
  builder.insert = vi.fn((value: Record<string, unknown>) => {
    operation = "insert";
    payload = value;
    return builder;
  });
  builder.update = vi.fn((value: Record<string, unknown>) => {
    operation = "update";
    payload = value;
    return builder;
  });

  const terminal = () => {
    if (table === "billing_webhook_events" && operation === "insert") {
      if (db.duplicate) {
        return Promise.resolve({
          data: null,
          error: { code: "23505", message: "duplicate" },
        });
      }
      return Promise.resolve({ data: { id: "event-row-1" }, error: null });
    }
    if (table === "billing_webhook_events" && operation === "update") {
      db.eventUpdates.push(payload);
      return Promise.resolve({ data: null, error: null });
    }
    if (table === "billing_webhook_events") {
      return Promise.resolve({ data: db.existingEvent, error: null });
    }
    if (table === "billing_orders" && operation === "update") {
      db.orderUpdates.push(payload);
      return Promise.resolve({ data: null, error: null });
    }
    if (table === "billing_orders") {
      return Promise.resolve({ data: db.order, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  };

  builder.single = vi.fn(terminal);
  builder.maybeSingle = vi.fn(terminal);
  builder.then = (resolve: (value: unknown) => unknown) =>
    terminal().then(resolve);
  return builder;
}

const adminMock = {
  from: vi.fn((table: string) => makeBuilder(table)),
  rpc: rpcMock,
};

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => adminMock,
}));

import { POST } from "./route";

function webhookRequest(
  event: string,
  overrides: Record<string, unknown> = {},
  token = "webhook-secret",
) {
  return new Request("http://localhost/api/billing/asaas/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "asaas-access-token": token,
    },
    body: JSON.stringify({
      id: `evt-${event}`,
      event,
      payment: {
        id: "pay-1",
        externalReference: "order-1",
      },
      ...overrides,
    }),
  });
}

describe("POST /api/billing/asaas/webhook", () => {
  beforeEach(() => {
    process.env.ASAAS_WEBHOOK_TOKEN = "webhook-secret";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
    db = {
      duplicate: false,
      existingEvent: null,
      order: {
        id: "order-1",
        account_id: "acct-1",
        kind: "radar_package",
        radar_credits: 300,
      },
      eventUpdates: [],
      orderUpdates: [],
    };
    rpcMock.mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.ASAAS_WEBHOOK_TOKEN;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it("returns 503 when the webhook secret is missing", async () => {
    delete process.env.ASAAS_WEBHOOK_TOKEN;
    const response = await POST(webhookRequest("PAYMENT_RECEIVED"));
    expect(response.status).toBe(503);
    expect(adminMock.from).not.toHaveBeenCalled();
  });

  it("rejects an invalid asaas-access-token", async () => {
    const response = await POST(
      webhookRequest("PAYMENT_RECEIVED", {}, "wrong-secret"),
    );
    expect(response.status).toBe(401);
    expect(adminMock.from).not.toHaveBeenCalled();
  });

  it("acknowledges a duplicate provider event without granting twice", async () => {
    db.duplicate = true;
    db.existingEvent = {
      id: "event-row-1",
      processing_status: "processed",
    };
    const response = await POST(webhookRequest("PAYMENT_RECEIVED"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.duplicate).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reprocesses a previously failed delivery of the same provider event", async () => {
    db.duplicate = true;
    db.existingEvent = {
      id: "event-row-1",
      processing_status: "failed",
    };
    const response = await POST(webhookRequest("PAYMENT_RECEIVED"));
    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(db.eventUpdates).toContainEqual(
      expect.objectContaining({ processing_status: "processed" }),
    );
  });

  it.each(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"])(
    "grants Radar credits on %s with a stable idempotency key",
    async (event) => {
      const response = await POST(webhookRequest(event));
      expect(response.status).toBe(200);
      expect(rpcMock).toHaveBeenCalledWith(
        "grant_radar_package_credits",
        {
          p_account_id: "acct-1",
          p_order_id: "order-1",
          p_credits: 300,
          p_idempotency_key: "asaas:order-1:radar-package",
        },
      );
      expect(db.orderUpdates).toContainEqual(
        expect.objectContaining({ status: "paid" }),
      );
      expect(db.eventUpdates).toContainEqual(
        expect.objectContaining({
          processing_status: "processed",
          billing_order_id: "order-1",
        }),
      );
    },
  );

  it("does not grant credits for non-payment events", async () => {
    const response = await POST(webhookRequest("PAYMENT_OVERDUE"));
    expect(response.status).toBe(200);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(db.orderUpdates).toContainEqual(
      expect.objectContaining({ status: "past_due" }),
    );
  });

  it("acknowledges events for unknown orders without retry storms", async () => {
    db.order = null;
    const response = await POST(webhookRequest("PAYMENT_RECEIVED"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.ignored).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
  });
});
