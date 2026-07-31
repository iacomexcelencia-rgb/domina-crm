import { NextResponse } from "next/server";

import {
  AsaasConfigurationError,
  getAsaasWebhookToken,
  isValidWebhookToken,
} from "@/lib/billing/asaas";
import { supabaseAdmin } from "@/lib/supabase/admin";

type AsaasWebhook = {
  id?: string;
  event?: string;
  payment?: {
    id?: string;
    status?: string;
    externalReference?: string | null;
    subscription?: string | null;
  };
};

// Expected additive DB/RPC contract. The RPC must itself treat
// p_idempotency_key as unique because CONFIRMED and RECEIVED may both arrive.
type BillingOrder = {
  id: string;
  account_id: string;
  kind: string;
  product_code: string;
  radar_credits: number | null;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
};

const PAID_EVENTS = new Set(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"]);

function orderStatusForEvent(event: string) {
  if (PAID_EVENTS.has(event)) return "paid";
  if (event === "PAYMENT_OVERDUE") return "past_due";
  if (
    event === "PAYMENT_REFUNDED" ||
    event === "PAYMENT_REFUND_IN_PROGRESS"
  ) {
    return "refunded";
  }
  if (
    event === "PAYMENT_DELETED" ||
    event === "PAYMENT_CREDIT_CARD_CAPTURE_REFUSED"
  ) {
    return "canceled";
  }
  return null;
}

function serviceUnavailable(message: string) {
  return NextResponse.json(
    { error: "billing_unavailable", message },
    { status: 503 },
  );
}

function isUniqueViolation(error: { code?: string } | null) {
  return error?.code === "23505";
}

export async function POST(request: Request) {
  let expectedToken: string;
  try {
    expectedToken = getAsaasWebhookToken();
    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    ) {
      throw new AsaasConfigurationError(
        "Supabase service configuration is missing",
      );
    }
  } catch (error) {
    return serviceUnavailable(
      error instanceof Error
        ? error.message
        : "Billing configuration is unavailable",
    );
  }

  if (
    !isValidWebhookToken(
      request.headers.get("asaas-access-token"),
      expectedToken,
    )
  ) {
    return NextResponse.json(
      { error: "invalid_webhook_token" },
      { status: 401 },
    );
  }

  const payload = (await request.json().catch(() => null)) as AsaasWebhook | null;
  if (!payload?.id || !payload.event) {
    return NextResponse.json(
      { error: "invalid_webhook_payload" },
      { status: 400 },
    );
  }

  const admin = supabaseAdmin();
  const { data: eventRow, error: eventError } = await admin
    .from("billing_webhook_events")
    .insert({
      provider: "asaas",
      provider_event_id: payload.id,
      event_type: payload.event,
      provider_payment_id: payload.payment?.id ?? null,
      payload,
      processing_status: "processing",
    })
    .select("id")
    .single();

  let eventId = eventRow?.id as string | undefined;
  if (isUniqueViolation(eventError)) {
    const { data: existingEvent, error: existingError } = await admin
      .from("billing_webhook_events")
      .select("id, processing_status")
      .eq("provider", "asaas")
      .eq("provider_event_id", payload.id)
      .maybeSingle();
    if (existingError || !existingEvent) {
      return NextResponse.json(
        { error: "webhook_persistence_failed" },
        { status: 500 },
      );
    }
    if (
      existingEvent.processing_status === "processed" ||
      existingEvent.processing_status === "ignored"
    ) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    eventId = existingEvent.id;
  } else if (eventError || !eventId) {
    console.error("[asaas-webhook] could not persist event:", eventError);
    return NextResponse.json(
      { error: "webhook_persistence_failed" },
      { status: 500 },
    );
  }

  try {
    let order: BillingOrder | null = null;
    const externalReference = payload.payment?.externalReference;
    if (externalReference) {
      const result = await admin
        .from("billing_orders")
        .select(
          "id, account_id, kind, product_code, radar_credits, provider_customer_id, provider_subscription_id",
        )
        .eq("id", externalReference)
        .maybeSingle();
      if (result.error) throw result.error;
      order = result.data as BillingOrder | null;
    }
    if (!order && payload.payment?.id) {
      const result = await admin
        .from("billing_orders")
        .select(
          "id, account_id, kind, product_code, radar_credits, provider_customer_id, provider_subscription_id",
        )
        .eq("provider", "asaas")
        .eq("provider_payment_id", payload.payment.id)
        .maybeSingle();
      if (result.error) throw result.error;
      order = result.data as BillingOrder | null;
    }
    if (!order && payload.payment?.subscription) {
      const result = await admin
        .from("billing_orders")
        .select(
          "id, account_id, kind, product_code, radar_credits, provider_customer_id, provider_subscription_id",
        )
        .eq("provider", "asaas")
        .eq("provider_subscription_id", payload.payment.subscription)
        .maybeSingle();
      if (result.error) throw result.error;
      order = result.data as BillingOrder | null;
    }

    if (!order) {
      await admin
        .from("billing_webhook_events")
        .update({ processing_status: "ignored", processed_at: new Date().toISOString() })
        .eq("id", eventId!);
      return NextResponse.json({ received: true, ignored: true });
    }

    const nextStatus = orderStatusForEvent(payload.event);
    if (nextStatus) {
      const { error } = await admin
        .from("billing_orders")
        .update({
          status: nextStatus,
          provider_payment_id: payload.payment?.id ?? null,
          paid_at: PAID_EVENTS.has(payload.event)
            ? new Date().toISOString()
            : undefined,
        })
        .eq("id", order.id);
      if (error) throw error;
    }

    if (
      PAID_EVENTS.has(payload.event) &&
      order.kind === "radar_package" &&
      order.radar_credits &&
      order.radar_credits > 0
    ) {
      const { error } = await admin.rpc("grant_radar_package_credits", {
        p_account_id: order.account_id,
        p_order_id: order.id,
        p_credits: order.radar_credits,
        p_idempotency_key: `asaas:${order.id}:radar-package`,
      });
      if (error) throw error;
    }

    if (order.kind === "subscription") {
      if (PAID_EVENTS.has(payload.event)) {
        const paymentId = payload.payment?.id ?? order.id;
        const { error } = await admin.rpc("activate_domina_subscription", {
          p_account_id: order.account_id,
          p_plan_code: order.product_code,
          p_provider_customer_id: order.provider_customer_id,
          p_provider_subscription_id:
            payload.payment?.subscription ?? order.provider_subscription_id,
          p_cycle_key: `asaas:${paymentId}`,
        });
        if (error) throw error;
      } else if (payload.event === "PAYMENT_OVERDUE") {
        const { error } = await admin
          .from("accounts")
          .update({
            billing_status: "past_due",
            billing_updated_at: new Date().toISOString(),
          })
          .eq("id", order.account_id);
        if (error) throw error;
      } else if (
        payload.event === "PAYMENT_DELETED" ||
        payload.event === "PAYMENT_REFUNDED"
      ) {
        const { error } = await admin
          .from("accounts")
          .update({
            billing_status: "canceled",
            mirror_send_enabled: false,
            billing_updated_at: new Date().toISOString(),
          })
          .eq("id", order.account_id);
        if (error) throw error;
      }
    }

    const { error: processedError } = await admin
      .from("billing_webhook_events")
      .update({
        processing_status: "processed",
        billing_order_id: order.id,
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId!);
    if (processedError) throw processedError;

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[asaas-webhook] processing failed:", error);
    await admin
      .from("billing_webhook_events")
      .update({
        processing_status: "failed",
        processing_error:
          error instanceof Error ? error.message.slice(0, 500) : "Unknown error",
      })
      .eq("id", eventId!);
    return NextResponse.json(
      { error: "webhook_processing_failed" },
      { status: 500 },
    );
  }
}
