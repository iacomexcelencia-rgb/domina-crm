import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  findCustomer: vi.fn(),
  createPayment: vi.fn(),
  createSubscription: vi.fn(),
  updateSubscriptionAmount: vi.fn(),
  removeSubscription: vi.fn(),
  listSubscriptionPayments: vi.fn(),
  getPixQrCode: vi.fn(),
}));

vi.mock('@/lib/auth/account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/account')>();
  return { ...actual, requireRole: mocks.requireRole };
});

vi.mock('@/lib/billing/asaas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/asaas')>();
  return {
    ...actual,
    findOrCreateAsaasCustomer: mocks.findCustomer,
    createAsaasPayment: mocks.createPayment,
    createAsaasSubscription: mocks.createSubscription,
    updateAsaasSubscriptionAmount: mocks.updateSubscriptionAmount,
    removeAsaasSubscription: mocks.removeSubscription,
    listAsaasSubscriptionPayments: mocks.listSubscriptionPayments,
    getAsaasPixQrCode: mocks.getPixQrCode,
  };
});

type DbState = {
  previousOrder: Record<string, unknown> | null;
  insertedOrder: Record<string, unknown> | null;
  updatedOrder: Record<string, unknown> | null;
};

let db: DbState;

function makeBuilder() {
  let operation = 'select';
  let payload: Record<string, unknown> = {};
  const builder: Record<string, unknown> = {};
  const chain = () => builder;

  builder.select = vi.fn(chain);
  builder.eq = vi.fn(chain);
  builder.insert = vi.fn((value: Record<string, unknown>) => {
    operation = 'insert';
    payload = value;
    return builder;
  });
  builder.update = vi.fn((value: Record<string, unknown>) => {
    operation = 'update';
    payload = value;
    return builder;
  });

  const terminal = () => {
    if (operation === 'insert') {
      db.insertedOrder = { id: 'order-1', ...payload };
      return Promise.resolve({ data: { id: 'order-1' }, error: null });
    }
    if (operation === 'update') {
      db.updatedOrder = { ...db.insertedOrder, ...payload };
      return Promise.resolve({ data: db.updatedOrder, error: null });
    }
    return Promise.resolve({ data: db.previousOrder, error: null });
  };
  builder.maybeSingle = vi.fn(terminal);
  builder.single = vi.fn(terminal);
  builder.then = (resolve: (value: unknown) => unknown) =>
    terminal().then(resolve);
  return builder;
}

const adminMock = {
  from: vi.fn(() => makeBuilder()),
};

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => adminMock,
}));

import { POST } from './route';

function checkoutRequest(
  product: string,
  overrides: Record<string, unknown> = {}
) {
  return new Request('http://localhost/api/billing/asaas/checkout', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': `checkout-${product}-001`,
    },
    body: JSON.stringify({
      product,
      billingType: 'PIX',
      customer: {
        name: 'Empresa Teste',
        cpfCnpj: '12345678901',
        email: 'financeiro@example.com',
      },
      ...overrides,
    }),
  });
}

describe('POST /api/billing/asaas/checkout', () => {
  beforeEach(() => {
    process.env.ASAAS_API_KEY = 'asaas-test-key';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role';
    db = {
      previousOrder: null,
      insertedOrder: null,
      updatedOrder: null,
    };
    adminMock.from.mockClear();
    mocks.requireRole.mockResolvedValue({
      accountId: 'acct-1',
      userId: 'user-1',
      role: 'admin',
    });
    mocks.findCustomer.mockResolvedValue({ id: 'cus-1' });
    mocks.createPayment.mockResolvedValue({
      id: 'pay-1',
      invoiceUrl: 'https://asaas.example/invoice',
    });
    mocks.createSubscription.mockResolvedValue({ id: 'sub-1' });
    mocks.updateSubscriptionAmount.mockResolvedValue({ id: 'sub-1' });
    mocks.removeSubscription.mockResolvedValue({ id: 'sub-1', deleted: true });
    mocks.listSubscriptionPayments.mockResolvedValue({
      data: [{ id: 'pay-sub-1', invoiceUrl: 'https://asaas.example/sub' }],
    });
    mocks.getPixQrCode.mockResolvedValue({
      encodedImage: 'base64',
      payload: 'pix-copy-paste',
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.ASAAS_API_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it('returns 503 before authentication when Asaas is not configured', async () => {
    delete process.env.ASAAS_API_KEY;
    const response = await POST(checkoutRequest('essential'));
    expect(response.status).toBe(503);
    expect(mocks.requireRole).not.toHaveBeenCalled();
  });

  it('creates the single DOMINA subscription for 7990 per month', async () => {
    const response = await POST(checkoutRequest('complete'));
    expect(response.status).toBe(201);
    expect(db.insertedOrder).toMatchObject({
      product_code: 'complete',
      kind: 'subscription',
      amount_cents: 7990,
      currency: 'BRL',
    });
    expect(mocks.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 7990,
        billingType: 'PIX',
        description: 'DOMINA CRM - assinatura mensal',
      })
    );
    expect(mocks.updateSubscriptionAmount).not.toHaveBeenCalled();
    expect(mocks.removeSubscription).not.toHaveBeenCalled();
    expect(mocks.getPixQrCode).toHaveBeenCalledWith('pay-sub-1');
  });

  it('maps an old Essential checkout link to the single current plan', async () => {
    const response = await POST(checkoutRequest('essential'));

    expect(response.status).toBe(201);
    expect(db.insertedOrder).toMatchObject({
      product_code: 'complete',
      amount_cents: 7990,
    });
  });

  it('removes the subscription if its first payment cannot be found', async () => {
    mocks.listSubscriptionPayments.mockResolvedValueOnce({ data: [] });

    const response = await POST(checkoutRequest('complete'));

    expect(response.status).toBe(500);
    expect(mocks.removeSubscription).toHaveBeenCalledWith('sub-1');
    expect(db.updatedOrder).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['radar_100', 1990, 100],
    ['radar_300', 4990, 300],
    ['radar_1000', 12990, 1000],
  ])(
    'creates %s with the exact catalog price',
    async (code, cents, credits) => {
      const response = await POST(checkoutRequest(code));
      expect(response.status).toBe(201);
      expect(db.insertedOrder).toMatchObject({
        product_code: code,
        kind: 'radar_package',
        amount_cents: cents,
        radar_credits: credits,
      });
      expect(mocks.createPayment).toHaveBeenCalledWith(
        expect.objectContaining({ amountCents: cents })
      );
    }
  );

  it('returns an existing order without calling Asaas again', async () => {
    db.previousOrder = {
      id: 'order-existing',
      account_id: 'acct-1',
      product_code: 'radar_100',
      amount_cents: 1990,
      status: 'awaiting_payment',
    };
    const response = await POST(checkoutRequest('radar_100'));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.idempotent).toBe(true);
    expect(mocks.findCustomer).not.toHaveBeenCalled();
  });
});
