import { timingSafeEqual } from 'node:crypto';

const DOMINA_SUBSCRIPTION = {
  code: 'complete',
  kind: 'subscription',
  amountCents: 7990,
  recurringAmountCents: 7990,
  radarCredits: null,
} as const;

export const ASAAS_PRODUCTS = {
  // Compatibility alias for old checkout links. New orders are always
  // recorded as the single current subscription (`complete`).
  essential: DOMINA_SUBSCRIPTION,
  complete: DOMINA_SUBSCRIPTION,
  radar_100: {
    code: 'radar_100',
    kind: 'radar_package',
    amountCents: 1990,
    radarCredits: 100,
  },
  radar_300: {
    code: 'radar_300',
    kind: 'radar_package',
    amountCents: 4990,
    radarCredits: 300,
  },
  radar_1000: {
    code: 'radar_1000',
    kind: 'radar_package',
    amountCents: 12990,
    radarCredits: 1000,
  },
} as const;

export type AsaasProductCode = keyof typeof ASAAS_PRODUCTS;
export type AsaasBillingType = 'PIX' | 'BOLETO' | 'CREDIT_CARD';

export interface AsaasCustomerInput {
  name: string;
  cpfCnpj: string;
  email?: string;
  mobilePhone?: string;
}

export interface AsaasCreditCard {
  holderName: string;
  number: string;
  expiryMonth: string;
  expiryYear: string;
  ccv: string;
}

export interface AsaasCreditCardHolderInfo {
  name: string;
  email: string;
  cpfCnpj: string;
  postalCode: string;
  addressNumber: string;
  addressComplement?: string;
  phone?: string;
  mobilePhone?: string;
}

export interface AsaasCustomer {
  id: string;
  name?: string;
  externalReference?: string;
}

export interface AsaasPayment {
  id: string;
  status?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  billingType?: AsaasBillingType;
  externalReference?: string;
  subscription?: string;
}

export interface AsaasSubscription {
  id: string;
  status?: string;
  externalReference?: string;
}

export interface AsaasPixQrCode {
  encodedImage: string;
  payload: string;
  expirationDate?: string;
}

interface AsaasList<T> {
  data: T[];
  hasMore?: boolean;
  totalCount?: number;
}

interface PaymentMethodData {
  creditCard?: AsaasCreditCard;
  creditCardHolderInfo?: AsaasCreditCardHolderInfo;
}

export class AsaasConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AsaasConfigurationError';
  }
}

export class AsaasApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details: unknown) {
    super(message);
    this.name = 'AsaasApiError';
    this.status = status;
    this.details = details;
  }
}

export function getAsaasProduct(value: unknown) {
  if (typeof value !== 'string' || !(value in ASAAS_PRODUCTS)) {
    return null;
  }
  return ASAAS_PRODUCTS[value as AsaasProductCode];
}

export function isAsaasBillingType(value: unknown): value is AsaasBillingType {
  return value === 'PIX' || value === 'BOLETO' || value === 'CREDIT_CARD';
}

export function getAsaasConfig() {
  const apiKey = process.env.ASAAS_API_KEY?.trim();
  if (!apiKey) {
    throw new AsaasConfigurationError('ASAAS_API_KEY is not configured');
  }

  return {
    apiKey,
    baseUrl: (
      process.env.ASAAS_API_URL?.trim() || 'https://api.asaas.com/v3'
    ).replace(/\/+$/, ''),
  };
}

export function getAsaasWebhookToken() {
  const token = process.env.ASAAS_WEBHOOK_TOKEN?.trim();
  if (!token) {
    throw new AsaasConfigurationError('ASAAS_WEBHOOK_TOKEN is not configured');
  }
  return token;
}

export function isValidWebhookToken(received: string | null, expected: string) {
  if (!received) return false;
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}

function getAsaasErrorMessage(payload: unknown, status: number) {
  if (
    payload &&
    typeof payload === 'object' &&
    'errors' in payload &&
    Array.isArray(payload.errors)
  ) {
    const messages = payload.errors
      .map((item) =>
        item && typeof item === 'object' && 'description' in item
          ? String(item.description)
          : ''
      )
      .filter(Boolean);
    if (messages.length > 0) return messages.join('; ');
  }
  return `Asaas request failed with status ${status}`;
}

export async function asaasRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const config = getAsaasConfig();
  const response = await fetch(`${config.baseUrl}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'user-agent': 'DOMINA-CRM/1.0',
      access_token: config.apiKey,
      ...init.headers,
    },
  });

  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    throw new AsaasApiError(
      getAsaasErrorMessage(payload, response.status),
      response.status,
      payload
    );
  }
  return payload as T;
}

export async function findOrCreateAsaasCustomer(
  accountId: string,
  input: AsaasCustomerInput
) {
  const query = new URLSearchParams({
    externalReference: accountId,
    limit: '1',
  });
  const existing = await asaasRequest<AsaasList<AsaasCustomer>>(
    `/customers?${query.toString()}`
  );
  if (existing.data[0]) return existing.data[0];

  return asaasRequest<AsaasCustomer>('/customers', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      externalReference: accountId,
    }),
  });
}

export async function createAsaasSubscription(input: {
  customerId: string;
  billingType: AsaasBillingType;
  amountCents: number;
  nextDueDate: string;
  externalReference: string;
  description: string;
  paymentMethodData?: PaymentMethodData;
}) {
  return asaasRequest<AsaasSubscription>('/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      customer: input.customerId,
      billingType: input.billingType,
      value: input.amountCents / 100,
      nextDueDate: input.nextDueDate,
      cycle: 'MONTHLY',
      description: input.description,
      externalReference: input.externalReference,
      ...input.paymentMethodData,
    }),
  });
}

export async function updateAsaasSubscriptionAmount(
  subscriptionId: string,
  amountCents: number
) {
  return asaasRequest<AsaasSubscription>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        value: amountCents / 100,
        updatePendingPayments: false,
      }),
    }
  );
}

export async function removeAsaasSubscription(subscriptionId: string) {
  return asaasRequest<{ deleted: boolean; id: string }>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { method: 'DELETE' }
  );
}

export async function listAsaasSubscriptionPayments(subscriptionId: string) {
  return asaasRequest<AsaasList<AsaasPayment>>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}/payments?limit=1`
  );
}

export async function createAsaasPayment(input: {
  customerId: string;
  billingType: AsaasBillingType;
  amountCents: number;
  dueDate: string;
  externalReference: string;
  description: string;
  paymentMethodData?: PaymentMethodData;
}) {
  return asaasRequest<AsaasPayment>('/payments', {
    method: 'POST',
    body: JSON.stringify({
      customer: input.customerId,
      billingType: input.billingType,
      value: input.amountCents / 100,
      dueDate: input.dueDate,
      description: input.description,
      externalReference: input.externalReference,
      ...input.paymentMethodData,
    }),
  });
}

export async function getAsaasPixQrCode(paymentId: string) {
  return asaasRequest<AsaasPixQrCode>(
    `/payments/${encodeURIComponent(paymentId)}/pixQrCode`
  );
}

export function todayIsoDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}
