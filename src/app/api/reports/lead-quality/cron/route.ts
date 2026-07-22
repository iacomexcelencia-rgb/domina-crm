import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  aggregateLeadQualityEvents,
  renderLeadQualityEmail,
  type LeadQualityEventRow,
} from "@/lib/reports/lead-quality";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorized(request: Request): boolean {
  const expected =
    process.env.LEAD_QUALITY_CRON_SECRET ??
    process.env.CRON_SECRET ??
    process.env.AUTOMATION_CRON_SECRET;
  if (!expected) return false;
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return bearer === expected || request.headers.get("x-cron-secret") === expected;
}

function previousFortalezaDay(): {
  reportDate: string;
  start: string;
  end: string;
} {
  const localNow = new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Fortaleza" }),
  );
  localNow.setDate(localNow.getDate() - 1);
  const reportDate = [
    localNow.getFullYear(),
    String(localNow.getMonth() + 1).padStart(2, "0"),
    String(localNow.getDate()).padStart(2, "0"),
  ].join("-");
  const start = new Date(`${reportDate}T00:00:00-03:00`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { reportDate, start: start.toISOString(), end: end.toISOString() };
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const resendApiKey = process.env.RESEND_API_KEY;
  const from = process.env.LEAD_QUALITY_FROM_EMAIL;
  if (!resendApiKey || !from) {
    return NextResponse.json(
      { error: "Envio de e-mail não configurado" },
      { status: 503 },
    );
  }

  const admin = supabaseAdmin();
  const { reportDate, start, end } = previousFortalezaDay();
  const { data: settings, error: settingsError } = await admin
    .from("lead_quality_report_settings")
    .select("account_id,recipients")
    .eq("enabled", true);

  if (settingsError) {
    return NextResponse.json({ error: settingsError.message }, { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const setting of settings ?? []) {
    const recipients = (setting.recipients as string[] | null) ?? [];
    if (recipients.length === 0) {
      skipped += 1;
      continue;
    }

    const { data: existing } = await admin
      .from("lead_quality_report_deliveries")
      .select("status")
      .eq("account_id", setting.account_id)
      .eq("report_date", reportDate)
      .maybeSingle();
    if (existing?.status === "sent") {
      skipped += 1;
      continue;
    }

    const [{ data: account }, { data: events, error: eventsError }] =
      await Promise.all([
        admin.from("accounts").select("name").eq("id", setting.account_id).single(),
        admin
          .from("deal_outcome_events")
          .select(
            "id,outcome_type,created_at,criterion:deal_outcome_criteria(id,name),deal:deals(id,title),contact:contacts(id,name,phone)",
          )
          .eq("account_id", setting.account_id)
          .gte("created_at", start)
          .lt("created_at", end)
          .order("created_at", { ascending: false }),
      ]);

    if (eventsError) {
      failed += 1;
      await admin.from("lead_quality_report_deliveries").upsert(
        {
          account_id: setting.account_id,
          report_date: reportDate,
          recipients,
          status: "failed",
          error_message: eventsError.message,
        },
        { onConflict: "account_id,report_date" },
      );
      continue;
    }

    const summary = aggregateLeadQualityEvents(
      (events ?? []) as unknown as LeadQualityEventRow[],
    );
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: recipients,
        subject: `DOMINA CRM | Qualidade dos leads - ${new Date(`${reportDate}T12:00:00-03:00`).toLocaleDateString("pt-BR")}`,
        html: renderLeadQualityEmail({
          accountName: account?.name ?? "DOMINA CRM",
          reportDate: new Date(`${reportDate}T12:00:00-03:00`).toLocaleDateString("pt-BR"),
          summary,
          appUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "https://dominacrm.vercel.app",
        }),
      }),
    });
    const responseBody = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };

    if (!response.ok) {
      failed += 1;
      await admin.from("lead_quality_report_deliveries").upsert(
        {
          account_id: setting.account_id,
          report_date: reportDate,
          recipients,
          status: "failed",
          error_message: responseBody.message ?? `HTTP ${response.status}`,
        },
        { onConflict: "account_id,report_date" },
      );
      continue;
    }

    sent += 1;
    await admin.from("lead_quality_report_deliveries").upsert(
      {
        account_id: setting.account_id,
        report_date: reportDate,
        recipients,
        status: "sent",
        provider_message_id: responseBody.id ?? null,
        sent_at: new Date().toISOString(),
        error_message: null,
      },
      { onConflict: "account_id,report_date" },
    );
  }

  return NextResponse.json({ reportDate, sent, failed, skipped });
}
