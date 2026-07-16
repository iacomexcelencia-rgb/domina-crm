import { NextResponse } from "next/server";

import { toErrorResponse } from "@/lib/auth/account";
import { requirePlatformAdmin } from "@/lib/auth/platform-admin";
import {
  isBillingPeriod,
  isBillingStatus,
  type BillingPeriod,
  type BillingStatus,
} from "@/lib/billing/status";

interface Params {
  params: Promise<{ id: string }>;
}

function addPeriod(date: Date, period: BillingPeriod | null) {
  const next = new Date(date);
  if (period === "annual") {
    next.setFullYear(next.getFullYear() + 1);
  } else {
    next.setMonth(next.getMonth() + 1);
  }
  return next.toISOString();
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const { user, admin } = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as
      | {
          billing_status?: unknown;
          billing_period?: unknown;
          subscription_ends_at?: unknown;
          manual_billing_note?: unknown;
        }
      | null;

    if (!body || !isBillingStatus(body.billing_status)) {
      return NextResponse.json(
        { error: "billing_status is required" },
        { status: 400 },
      );
    }

    const status: BillingStatus = body.billing_status;
    const period = isBillingPeriod(body.billing_period)
      ? body.billing_period
      : null;

    if (status === "active" && !period) {
      return NextResponse.json(
        { error: "billing_period is required for active accounts" },
        { status: 400 },
      );
    }

    const { data: current, error: currentErr } = await admin
      .from("accounts")
      .select(
        "id, billing_status, billing_period, subscription_started_at, subscription_ends_at",
      )
      .eq("id", id)
      .maybeSingle();

    if (currentErr) {
      console.error("[PATCH platform billing] current error:", currentErr);
      return NextResponse.json(
        { error: "Failed to load account" },
        { status: 500 },
      );
    }
    if (!current) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    const now = new Date();
    const explicitEnd =
      typeof body.subscription_ends_at === "string" &&
      body.subscription_ends_at.trim()
        ? new Date(body.subscription_ends_at)
        : null;

    if (explicitEnd && Number.isNaN(explicitEnd.getTime())) {
      return NextResponse.json(
        { error: "subscription_ends_at must be a valid date" },
        { status: 400 },
      );
    }

    const subscriptionEndsAt =
      status === "active"
        ? explicitEnd?.toISOString() ?? addPeriod(now, period)
        : status === "lifetime"
          ? null
          : explicitEnd?.toISOString() ?? current.subscription_ends_at ?? null;

    const update = {
      billing_status: status,
      billing_period: status === "active" ? period : null,
      subscription_started_at:
        status === "active"
          ? current.subscription_started_at ?? now.toISOString()
          : status === "lifetime"
            ? null
            : current.subscription_started_at,
      subscription_ends_at: subscriptionEndsAt,
      manual_billing_note:
        typeof body.manual_billing_note === "string"
          ? body.manual_billing_note.trim() || null
          : null,
      billing_updated_at: now.toISOString(),
    };

    const { data: updated, error: updateErr } = await admin
      .from("accounts")
      .update(update)
      .eq("id", id)
      .select(
        "id, name, billing_status, billing_period, trial_ends_at, subscription_ends_at, manual_billing_note, billing_updated_at",
      )
      .single();

    if (updateErr) {
      console.error("[PATCH platform billing] update error:", updateErr);
      return NextResponse.json(
        { error: "Failed to update billing" },
        { status: 500 },
      );
    }

    await admin.from("billing_events").insert({
      account_id: id,
      actor_user_id: user.id,
      event_type: "manual_update",
      previous_status: current.billing_status,
      new_status: status,
      previous_period: current.billing_period,
      new_period: update.billing_period,
      previous_subscription_ends_at: current.subscription_ends_at,
      new_subscription_ends_at: update.subscription_ends_at,
      note: update.manual_billing_note,
    });

    return NextResponse.json({ account: updated });
  } catch (err) {
    return toErrorResponse(err);
  }
}
