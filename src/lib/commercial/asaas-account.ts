import { timingSafeEqual } from 'node:crypto';

export type CommercialBillingType =
  'UNDEFINED' | 'PIX' | 'BOLETO' | 'CREDIT_CARD';
export type AsaasEnvironment = 'sandbox' | 'production';

export interface CommercialAsaasPayment {
  id: string;
  customer?: string;
  installment?: string;
  status?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  billingType?: CommercialBillingType;
  externalReference?: string;
  value?: number;
  dueDate?: string;
}

interface AsaasList<T> {
  data: T[];
  hasMore?: boolean;
}

export class CommercialAsaasError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: unknown
  ) {
    super(message);
    this.name = 'CommercialAsaasError';
  }
}

export function asaasBaseUrl(environment: AsaasEnvironment) {
  return environment === 'production'
    ? 'https://api.asaas.com/v3'
    : 'https://api-sandbox.asaas.com/v3';
}

function apiError(payload: unknown, status: number) {
  if (
    payload &&
    typeof payload === 'object' &&
    'errors' in payload &&
    Array.isArray(payload.errors)
  ) {
    const message = payload.errors
      .map((item) =>
        item && typeof item === 'object' && 'description' in item
          ? String(item.description)
          : ''
      )
      .filter(Boolean)
      .join('; ');
    if (message) return message;
  }
  return `Asaas request failed with status ${status}`;
}

export async function commercialAsaasRequest<T>(input: {
  apiKey: string;
  environment: AsaasEnvironment;
  path: string;
  init?: RequestInit;
}) {
  const response = await fetch(
    `${asaasBaseUrl(input.environment)}${input.path}`,
    {
      ...input.init,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'DOMINA-CRM-Commercial/1.0',
        access_token: input.apiKey,
        ...input.init?.headers,
      },
    }
  );
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    throw new CommercialAsaasError(
      apiError(payload, response.status),
      response.status,
      payload
    );
  }
  return payload as T;
}

export async function validateCommercialAsaasKey(input: {
  apiKey: string;
  environment: AsaasEnvironment;
}) {
  await commercialAsaasRequest<AsaasList<unknown>>({
    ...input,
    path: '/webhooks?limit=1',
  });
}

export async function provisionCommercialAsaasWebhook(input: {
  apiKey: string;
  environment: AsaasEnvironment;
  url: string;
  authToken: string;
  notificationEmail?: string | null;
}) {
  const listed = await commercialAsaasRequest<
    AsaasList<{ id: string; name?: string; url?: string }>
  >({
    apiKey: input.apiKey,
    environment: input.environment,
    path: '/webhooks?limit=100',
  });
  const current = listed.data.find(
    (webhook) => webhook.url === input.url || webhook.name === 'DOMINA CRM'
  );
  const body = {
    name: 'DOMINA CRM',
    url: input.url,
    email: input.notificationEmail || undefined,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    authToken: input.authToken,
    sendType: 'SEQUENTIALLY',
    events: [
      'PAYMENT_CREATED',
      'PAYMENT_UPDATED',
      'PAYMENT_CONFIRMED',
      'PAYMENT_RECEIVED',
      'PAYMENT_OVERDUE',
      'PAYMENT_DELETED',
      'PAYMENT_REFUNDED',
    ],
  };
  if (current) {
    return commercialAsaasRequest<{ id: string }>({
      apiKey: input.apiKey,
      environment: input.environment,
      path: `/webhooks/${encodeURIComponent(current.id)}`,
      init: { method: 'PUT', body: JSON.stringify(body) },
    });
  }
  return commercialAsaasRequest<{ id: string }>({
    apiKey: input.apiKey,
    environment: input.environment,
    path: '/webhooks',
    init: { method: 'POST', body: JSON.stringify(body) },
  });
}

export async function findOrCreateCommercialAsaasCustomer(input: {
  apiKey: string;
  environment: AsaasEnvironment;
  externalReference: string;
  name: string;
  cpfCnpj: string;
  email?: string | null;
  mobilePhone?: string | null;
}) {
  const query = new URLSearchParams({
    externalReference: input.externalReference,
    limit: '1',
  });
  const existing = await commercialAsaasRequest<AsaasList<{ id: string }>>({
    apiKey: input.apiKey,
    environment: input.environment,
    path: `/customers?${query.toString()}`,
  });
  if (existing.data[0]) return existing.data[0];
  return commercialAsaasRequest<{ id: string }>({
    apiKey: input.apiKey,
    environment: input.environment,
    path: '/customers',
    init: {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        cpfCnpj: input.cpfCnpj,
        email: input.email || undefined,
        mobilePhone: input.mobilePhone || undefined,
        externalReference: input.externalReference,
      }),
    },
  });
}

export async function findCommercialAsaasPayment(input: {
  apiKey: string;
  environment: AsaasEnvironment;
  externalReference: string;
}) {
  const query = new URLSearchParams({
    externalReference: input.externalReference,
    limit: '1',
  });
  const result = await commercialAsaasRequest<
    AsaasList<CommercialAsaasPayment>
  >({
    apiKey: input.apiKey,
    environment: input.environment,
    path: `/payments?${query.toString()}`,
  });
  return result.data[0] ?? null;
}

export async function createCommercialAsaasPayment(input: {
  apiKey: string;
  environment: AsaasEnvironment;
  customerId: string;
  billingType: CommercialBillingType;
  totalCents: number;
  dueDate: string;
  installmentCount: number;
  externalReference: string;
  description: string;
}) {
  const installments = input.installmentCount > 1;
  return commercialAsaasRequest<CommercialAsaasPayment>({
    apiKey: input.apiKey,
    environment: input.environment,
    path: '/payments',
    init: {
      method: 'POST',
      body: JSON.stringify({
        customer: input.customerId,
        billingType: input.billingType,
        dueDate: input.dueDate,
        description: input.description.slice(0, 500),
        externalReference: input.externalReference,
        ...(installments
          ? {
              installmentCount: input.installmentCount,
              totalValue: input.totalCents / 100,
            }
          : { value: input.totalCents / 100 }),
      }),
    },
  });
}

export function mapAsaasPaymentStatus(event: string, status?: string) {
  if (event === 'PAYMENT_RECEIVED' || status === 'RECEIVED') return 'received';
  if (event === 'PAYMENT_CONFIRMED' || status === 'CONFIRMED') {
    return 'confirmed';
  }
  if (event === 'PAYMENT_OVERDUE' || status === 'OVERDUE') return 'overdue';
  if (event === 'PAYMENT_REFUNDED' || status === 'REFUNDED') return 'refunded';
  if (
    event === 'PAYMENT_DELETED' ||
    status === 'DELETED' ||
    status === 'CANCELLED'
  ) {
    return 'cancelled';
  }
  return 'pending';
}

export function safeWebhookTokenEqual(
  received: string | null,
  expected: string
) {
  if (!received) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
