import { NextResponse } from "next/server";

import {
  AsaasApiError,
  AsaasConfigurationError,
  createAsaasPayment,
  createAsaasSubscription,
  findOrCreateAsaasCustomer,
  getAsaasConfig,
  getAsaasPixQrCode,
  getAsaasProduct,
  isAsaasBillingType,
  listAsaasSubscriptionPayments,
  todayIsoDate,
  type AsaasCreditCard,
  type AsaasCreditCardHolderInfo,
  type AsaasCustomerInput,
} from "@/lib/billing/asaas";
import {
  requireRole,
  toErrorResponse,
  UnauthorizedError,
  ForbiddenError,
  PaymentRequiredError,
} from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/supabase/admin";

type CheckoutBody = {
  product?: unknown;
  billingType?: unknown;
  customer?: Partial<AsaasCustomerInput>;
  creditCard?: Partial<AsaasCreditCard>;
  creditCardHolderInfo?: Partial<AsaasCreditCardHolderInfo>;
  idempotencyKey?: unknown;
};

// Expected additive DB contract: billing_orders stores these provider/order
// fields and accounts.mirror_send_beta_enabled marks accounts admitted to the
// Complete beta.
type BillingOrder = {
  id: string;
  account_id: string;
  product_code: string;
  kind: "subscription" | "radar_package";
  amount_cents: number;
  radar_credits: number | null;
  status: string;
  provider_customer_id?: string | null;
  provider_subscription_id?: string | null;
  provider_payment_id?: string | null;
  provider_invoice_url?: string | null;
};

function serviceUnavailable(message: string) {
  return NextResponse.json(
    { error: "billing_unavailable", message },
    { status: 503 },
  );
}

function validateServerConfiguration() {
  getAsaasConfig();
  for (const name of [
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]) {
    if (!process.env[name]?.trim()) {
      throw new AsaasConfigurationError(`${name} is not configured`);
    }
  }
}

function asRequiredString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validateCustomer(value: CheckoutBody["customer"]) {
  const name = asRequiredString(value?.name);
  const cpfCnpj = asRequiredString(value?.cpfCnpj)?.replace(/\D/g, "");
  if (!name || !cpfCnpj) return null;
  return {
    name,
    cpfCnpj,
    ...(asRequiredString(value?.email)
      ? { email: asRequiredString(value?.email)! }
      : {}),
    ...(asRequiredString(value?.mobilePhone)
      ? { mobilePhone: asRequiredString(value?.mobilePhone)! }
      : {}),
  };
}

function validateCardData(body: CheckoutBody) {
  const card = body.creditCard;
  const holder = body.creditCardHolderInfo;
  const creditCard = {
    holderName: asRequiredString(card?.holderName),
    number: asRequiredString(card?.number)?.replace(/\s/g, ""),
    expiryMonth: asRequiredString(card?.expiryMonth),
    expiryYear: asRequiredString(card?.expiryYear),
    ccv: asRequiredString(card?.ccv),
  };
  const creditCardHolderInfo = {
    name: asRequiredString(holder?.name),
    email: asRequiredString(holder?.email),
    cpfCnpj: asRequiredString(holder?.cpfCnpj)?.replace(/\D/g, ""),
    postalCode: asRequiredString(holder?.postalCode)?.replace(/\D/g, ""),
    addressNumber: asRequiredString(holder?.addressNumber),
    addressComplement: asRequiredString(holder?.addressComplement) ?? undefined,
    phone: asRequiredString(holder?.phone) ?? undefined,
    mobilePhone: asRequiredString(holder?.mobilePhone) ?? undefined,
  };
  if (
    Object.values(creditCard).some((value) => !value) ||
    [
      creditCardHolderInfo.name,
      creditCardHolderInfo.email,
      creditCardHolderInfo.cpfCnpj,
      creditCardHolderInfo.postalCode,
      creditCardHolderInfo.addressNumber,
    ].some((value) => !value)
  ) {
    return null;
  }
  return {
    creditCard: creditCard as AsaasCreditCard,
    creditCardHolderInfo:
      creditCardHolderInfo as AsaasCreditCardHolderInfo,
  };
}

function isAuthError(error: unknown) {
  return (
    error instanceof UnauthorizedError ||
    error instanceof ForbiddenError ||
    error instanceof PaymentRequiredError
  );
}

export async function POST(request: Request) {
  try {
    validateServerConfiguration();
  } catch (error) {
    if (error instanceof AsaasConfigurationError) {
      return serviceUnavailable(error.message);
    }
    return serviceUnavailable("Billing configuration is unavailable");
  }

  try {
    const context = await requireRole("admin");
    const body = (await request.json().catch(() => null)) as CheckoutBody | null;
    if (!body) {
      return NextResponse.json(
        { error: "invalid_json", message: "Corpo da requisição inválido." },
        { status: 400 },
      );
    }

    const product = getAsaasProduct(body.product);
    const billingType = body.billingType;
    const customer = validateCustomer(body.customer);
    const idempotencyKey =
      asRequiredString(request.headers.get("idempotency-key")) ??
      asRequiredString(body.idempotencyKey);

    if (!product || !isAsaasBillingType(billingType) || !customer) {
      return NextResponse.json(
        {
          error: "invalid_checkout",
          message: "Produto, forma de pagamento ou cliente inválido.",
        },
        { status: 400 },
      );
    }
    if (!idempotencyKey || idempotencyKey.length < 8) {
      return NextResponse.json(
        {
          error: "idempotency_key_required",
          message: "Informe uma chave de idempotência válida.",
        },
        { status: 400 },
      );
    }

    const admin = supabaseAdmin();

    if (product.code === "complete") {
      const { data: account } = await admin
        .from("accounts")
        .select("mirror_send_beta_enabled")
        .eq("id", context.accountId)
        .maybeSingle();
      const authorized = account?.mirror_send_beta_enabled === true;
      return NextResponse.json(
        {
          error: authorized
            ? "complete_beta_manual_activation"
            : "complete_beta_unavailable",
          message: authorized
            ? "Sua conta participa do beta. A ativação é manual e não gera cobrança pública."
            : "O plano DOMINA Completo está em beta e ainda não possui checkout público.",
        },
        { status: authorized ? 409 : 403 },
      );
    }

    const { data: previousOrder, error: previousError } = await admin
      .from("billing_orders")
      .select(
        "id, account_id, product_code, kind, amount_cents, radar_credits, status, provider_customer_id, provider_subscription_id, provider_payment_id, provider_invoice_url",
      )
      .eq("account_id", context.accountId)
      .eq("provider", "asaas")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (previousError) throw previousError;
    if (previousOrder) {
      return NextResponse.json({
        order: previousOrder as BillingOrder,
        idempotent: true,
      });
    }

    const paymentMethodData =
      billingType === "CREDIT_CARD" ? validateCardData(body) : undefined;
    if (billingType === "CREDIT_CARD" && !paymentMethodData) {
      return NextResponse.json(
        {
          error: "invalid_credit_card",
          message: "Dados do cartão ou do titular incompletos.",
        },
        { status: 400 },
      );
    }
    const validatedPaymentMethodData = paymentMethodData ?? undefined;

    const { data: order, error: orderError } = await admin
      .from("billing_orders")
      .insert({
        account_id: context.accountId,
        created_by: context.userId,
        provider: "asaas",
        product_code: product.code,
        kind: product.kind,
        amount_cents: product.amountCents,
        currency: "BRL",
        radar_credits: product.radarCredits,
        billing_type: billingType,
        status: "pending",
        idempotency_key: idempotencyKey,
      })
      .select("id")
      .single();
    if (orderError || !order) throw orderError ?? new Error("Order not created");

    const externalReference = order.id as string;
    try {
      const asaasCustomer = await findOrCreateAsaasCustomer(
        context.accountId,
        customer,
      );
      let subscriptionId: string | null = null;
      let paymentId: string | null = null;
      let invoiceUrl: string | null = null;

      if (product.kind === "subscription") {
        const subscription = await createAsaasSubscription({
          customerId: asaasCustomer.id,
          billingType,
          amountCents: product.amountCents,
          nextDueDate: todayIsoDate(),
          externalReference,
          description: "DOMINA Essencial - assinatura mensal",
          paymentMethodData: validatedPaymentMethodData,
        });
        subscriptionId = subscription.id;
        const payments = await listAsaasSubscriptionPayments(subscription.id);
        paymentId = payments.data[0]?.id ?? null;
        invoiceUrl = payments.data[0]?.invoiceUrl ?? null;
      } else {
        const payment = await createAsaasPayment({
          customerId: asaasCustomer.id,
          billingType,
          amountCents: product.amountCents,
          dueDate: todayIsoDate(),
          externalReference,
          description: `Pacote Radar - ${product.radarCredits} leads`,
          paymentMethodData: validatedPaymentMethodData,
        });
        paymentId = payment.id;
        invoiceUrl = payment.invoiceUrl ?? null;
      }

      const pix =
        billingType === "PIX" && paymentId
          ? await getAsaasPixQrCode(paymentId)
          : null;
      const { data: updatedOrder, error: updateError } = await admin
        .from("billing_orders")
        .update({
          provider_customer_id: asaasCustomer.id,
          provider_subscription_id: subscriptionId,
          provider_payment_id: paymentId,
          provider_invoice_url: invoiceUrl,
          status: "awaiting_payment",
        })
        .eq("id", externalReference)
        .select(
          "id, account_id, product_code, kind, amount_cents, radar_credits, status, provider_customer_id, provider_subscription_id, provider_payment_id, provider_invoice_url",
        )
        .single();
      if (updateError) throw updateError;

      return NextResponse.json(
        {
          order: updatedOrder as BillingOrder,
          pix,
          idempotent: false,
        },
        { status: 201 },
      );
    } catch (error) {
      await admin
        .from("billing_orders")
        .update({ status: "failed" })
        .eq("id", externalReference);
      throw error;
    }
  } catch (error) {
    if (isAuthError(error)) return toErrorResponse(error);
    if (error instanceof AsaasConfigurationError) {
      return serviceUnavailable(error.message);
    }
    if (error instanceof AsaasApiError) {
      return NextResponse.json(
        {
          error: "asaas_request_failed",
          message: error.message,
        },
        { status: 502 },
      );
    }
    console.error("[asaas-checkout] failed:", error);
    return NextResponse.json(
      {
        error: "checkout_failed",
        message: "Não foi possível iniciar a cobrança.",
      },
      { status: 500 },
    );
  }
}
