import type { SupabaseClient } from "@supabase/supabase-js";

import { generateReply } from "@/lib/ai/generate";
import { loadAiConfig } from "@/lib/ai/config";
import type { ChatMessage } from "@/lib/ai/types";
import { findExistingContact, isUniqueViolation } from "@/lib/contacts/dedupe";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import type { AccountContext } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { normalizePhone } from "@/lib/whatsapp/phone-utils";
import {
  draftToInsert,
  googlePlacesConfigured,
  searchGooglePlacesProspects,
  type PlacesProspectDraft,
} from "@/lib/radar/google-places";
import {
  RADAR_DEFAULT_STAGES,
  type RadarAiScript,
  type RadarDiscoveryCandidate,
  type RadarDiscoveryRun,
  type RadarCreditLedgerEntry,
  type RadarPipelineOption,
  type RadarPipelineStageOption,
  type RadarProspect,
  type RadarScriptKind,
  type RadarSnapshot,
  type RadarStage,
} from "@/lib/radar/types";

type DB = SupabaseClient;

interface ProspectInput {
  business_name?: unknown;
  contact_name?: unknown;
  phone?: unknown;
  whatsapp?: unknown;
  email?: unknown;
  instagram?: unknown;
  website?: unknown;
  niche?: unknown;
  city?: unknown;
  region?: unknown;
  address?: unknown;
  notes?: unknown;
}

export class RadarError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, opts: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "RadarError";
    this.status = opts.status ?? 400;
    this.code = opts.code ?? "radar_error";
  }
}

export async function getRadarSnapshot(ctx: AccountContext): Promise<RadarSnapshot> {
  const stages = await ensureRadarStages(ctx.supabase, ctx.accountId);

  const [
    prospects,
    runs,
    candidates,
    scripts,
    pipelines,
    pipelineStages,
    aiConfig,
    credits,
  ] = await Promise.all([
    listProspects(ctx.supabase, ctx.accountId),
    listRuns(ctx.supabase, ctx.accountId),
    listCandidates(ctx.supabase, ctx.accountId),
    listScripts(ctx.supabase, ctx.accountId),
    listPipelines(ctx.supabase),
    listPipelineStages(ctx.supabase),
    loadAiConfig(ctx.supabase, ctx.accountId, { requireActive: false }).catch(
      () => null,
    ),
    loadRadarCredits(ctx),
  ]);

  const contactedStage = stages.find((stage) =>
    ["contatado", "respondeu", "reuniao agendada"].includes(
      normalizeLabel(stage.name),
    ),
  );
  const contacted = contactedStage
    ? prospects.filter((p) => p.stage_id === contactedStage.id).length
    : prospects.filter((p) => p.last_contacted_at).length;

  return {
    stages,
    prospects,
    runs,
    candidates,
    scripts,
    pipelines,
    pipelineStages,
    metrics: {
      totalProspects: prospects.length,
      automaticRuns: runs.filter((run) => run.mode === "automatic").length,
      converted: prospects.filter((p) => p.converted_at).length,
      contacted,
      pendingFollowUps: prospects.filter(
        (p) => p.next_follow_up_at && !p.converted_at,
      ).length,
    },
    capabilities: {
      googlePlacesConfigured: googlePlacesConfigured(),
      aiConfigured: Boolean(aiConfig),
    },
    credits,
  };
}

async function loadRadarCredits(ctx: AccountContext): Promise<RadarSnapshot["credits"]> {
  const admin = supabaseAdmin();
  const { data: account, error: accountError } = await admin
    .from("accounts")
    .select("radar_credits_enabled")
    .eq("id", ctx.accountId)
    .single();
  if (accountError) throw accountError;

  if (account.radar_credits_enabled !== true) {
    return { enabled: false, balance: null, lowBalance: false, ledger: [] };
  }

  const [balanceResult, ledgerResult] = await Promise.all([
    admin.rpc("radar_credit_balance", { p_account_id: ctx.accountId }),
    ctx.supabase
      .from("radar_credit_ledger")
      .select("id, event_type, credit_delta, balance_after, created_at")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (balanceResult.error) throw balanceResult.error;
  if (ledgerResult.error) throw ledgerResult.error;

  const balance = Number(balanceResult.data ?? 0);
  const ledger: RadarCreditLedgerEntry[] = (ledgerResult.data ?? []).map(
    (entry) => ({
      id: entry.id as string,
      eventType: entry.event_type as RadarCreditLedgerEntry["eventType"],
      creditDelta: Number(entry.credit_delta),
      balanceAfter: Number(entry.balance_after),
      createdAt: entry.created_at as string,
    }),
  );
  return { enabled: true, balance, lowBalance: balance <= 20, ledger };
}

export async function createManualProspect(
  ctx: AccountContext,
  input: ProspectInput,
): Promise<RadarProspect> {
  const stages = await ensureRadarStages(ctx.supabase, ctx.accountId);
  const firstStage = stages[0];
  if (!firstStage) throw new RadarError("Nenhuma etapa do Radar encontrada.");

  const payload = prospectInputToInsert(input, {
    accountId: ctx.accountId,
    userId: ctx.userId,
    stageId: firstStage.id,
    sourceType: "manual",
  });

  const prospect = await insertProspect(ctx.supabase, payload);
  await Promise.all([
    recordActivity(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      prospectId: prospect.id,
      type: "created",
      title: "Prospect criado manualmente",
      body: prospect.business_name,
    }),
    recordUsage(ctx.supabase, ctx, "manual_search"),
  ]);
  return prospect;
}

export async function importProspects(
  ctx: AccountContext,
  input: { text?: unknown; niche?: unknown; city?: unknown },
): Promise<{ run: RadarDiscoveryRun; created: RadarProspect[]; skipped: number }> {
  const text = asString(input.text);
  if (!text) throw new RadarError("Cole uma lista para importar.");

  const stages = await ensureRadarStages(ctx.supabase, ctx.accountId);
  const firstStage = stages[0];
  if (!firstStage) throw new RadarError("Nenhuma etapa do Radar encontrada.");

  const parsed = parseProspectImport(text, {
    niche: asString(input.niche),
    city: asString(input.city),
  }).slice(0, 80);
  if (parsed.length === 0) {
    throw new RadarError("Nao encontrei prospects validos nessa lista.");
  }

  const run = await createRun(ctx.supabase, {
    accountId: ctx.accountId,
    userId: ctx.userId,
    mode: "import",
    sourceProvider: "import",
    niche: asString(input.niche),
    location: asString(input.city),
    targetCount: parsed.length,
    status: "running",
  });

  const created: RadarProspect[] = [];
  let skipped = 0;

  for (const row of parsed) {
    const payload = prospectInputToInsert(row, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      stageId: firstStage.id,
      sourceType: "import",
      runId: run.id,
    });
    const prospect = await insertProspect(ctx.supabase, payload).catch((err) => {
      if (isUniqueViolation(err)) return null;
      throw err;
    });
    if (prospect) {
      created.push(prospect);
      await recordActivity(ctx.supabase, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        prospectId: prospect.id,
        runId: run.id,
        type: "import",
        title: "Prospect importado",
        body: prospect.business_name,
      });
    } else {
      skipped++;
    }
  }

  const updatedRun = await finishRun(ctx.supabase, run.id, {
    accountId: ctx.accountId,
    resultsCount: parsed.length,
    savedCount: created.length,
    status: "completed",
  });
  await recordUsage(ctx.supabase, ctx, "import", created.length);

  return { run: updatedRun, created, skipped };
}

export async function runAutomaticDiscovery(
  ctx: AccountContext,
  input: { niche?: unknown; location?: unknown; targetCount?: unknown },
): Promise<{
  run: RadarDiscoveryRun;
  prospects: RadarProspect[];
  candidates: RadarDiscoveryCandidate[];
  duplicates: number;
}> {
  const niche = asString(input.niche);
  const location = asString(input.location);
  const requestedTargetCount = clampInt(input.targetCount, 20, 1, 60);
  if (!niche) throw new RadarError("Informe o nicho da prospeccao.");
  if (!location) throw new RadarError("Informe a cidade ou regiao.");

  const admin = supabaseAdmin();
  const { data: account, error: accountError } = await admin
    .from("accounts")
    .select("radar_credits_enabled")
    .eq("id", ctx.accountId)
    .single();
  if (accountError) throw accountError;

  const metered = account.radar_credits_enabled === true;
  await enforceAutomaticSearchRateLimit(admin, ctx.accountId);
  let targetCount = requestedTargetCount;
  if (metered) {
    const { data: balance, error: balanceError } = await admin.rpc(
      "radar_credit_balance",
      { p_account_id: ctx.accountId },
    );
    if (balanceError) throw balanceError;
    const available = Number(balance ?? 0);
    if (available <= 0) {
      throw new RadarError(
        "Seu saldo do Radar acabou. Adicione creditos para continuar prospectando.",
        { status: 402, code: "radar_credits_exhausted" },
      );
    }
    targetCount = Math.min(targetCount, available);
  }

  const stages = await ensureRadarStages(ctx.supabase, ctx.accountId);
  const firstStage = stages[0];
  if (!firstStage) throw new RadarError("Nenhuma etapa do Radar encontrada.");

  const run = await createRun(ctx.supabase, {
    accountId: ctx.accountId,
    userId: ctx.userId,
    mode: "automatic",
    sourceProvider: "google_places",
    niche,
    location,
    targetCount,
    status: "running",
    requestedFields: {
      provider: "google_places",
      fields: "displayName,formattedAddress,phone,website,googleMapsUri",
    },
  });

  let reservationId: string | null = null;
  try {
    if (metered) {
      const { data: reservationRows, error: reservationError } = await admin.rpc(
        "reserve_radar_credits",
        {
          p_account_id: ctx.accountId,
          p_requested: targetCount,
          p_idempotency_key: `radar-run:${run.id}`,
        },
      );
      if (reservationError) throw reservationError;
      const reservation = Array.isArray(reservationRows)
        ? reservationRows[0]
        : reservationRows;
      reservationId = reservation?.reservation_id ?? null;
      if (!reservationId) {
        throw new RadarError("Nao foi possivel reservar os creditos do Radar.");
      }
      await admin
        .from("radar_credit_reservations")
        .update({ run_id: run.id })
        .eq("id", reservationId);
    }

    const drafts = await searchGooglePlacesProspects({
      niche,
      location,
      targetCount,
    });

    const prospects: RadarProspect[] = [];
    const candidates: RadarDiscoveryCandidate[] = [];
    let duplicates = 0;

    for (const draft of drafts) {
      const validPhone = normalizePhone(draft.phone ?? "").length >= 10;
      if (!validPhone) {
        const candidate = await insertCandidate(ctx.supabase, draft, {
          accountId: ctx.accountId,
          runId: run.id,
          prospectId: null,
          status: "duplicate",
        });
        candidates.push(candidate);
        continue;
      }

      const prospectInsert = draftToInsert(draft, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        stageId: firstStage.id,
        runId: run.id,
      });

      const prospect = await insertProspect(ctx.supabase, prospectInsert).catch(
        (err) => {
          if (isUniqueViolation(err)) return null;
          throw err;
        },
      );

      if (prospect) {
        prospects.push(prospect);
        await recordActivity(ctx.supabase, {
          accountId: ctx.accountId,
          userId: ctx.userId,
          prospectId: prospect.id,
          runId: run.id,
          type: "automatic_search",
          title: "Encontrado pela IA automatica",
          body: draft.ai_summary,
          metadata: { source: draft.source_label },
        });
      } else {
        duplicates++;
      }

      const candidate = await insertCandidate(ctx.supabase, draft, {
        accountId: ctx.accountId,
        runId: run.id,
        prospectId: prospect?.id ?? null,
        status: prospect ? "saved" : "duplicate",
      });
      candidates.push(candidate);
    }

    const updatedRun = await finishRun(ctx.supabase, run.id, {
      accountId: ctx.accountId,
      resultsCount: drafts.length,
      savedCount: prospects.length,
      status: "completed",
    });
    await recordUsage(ctx.supabase, ctx, "automatic_search", 1);
    if (reservationId) {
      const { error: finalizeError } = await admin.rpc(
        "finalize_radar_credit_reservation",
        {
          p_reservation_id: reservationId,
          p_consumed: prospects.length,
        },
      );
      if (finalizeError) throw finalizeError;
    }

    return { run: updatedRun, prospects, candidates, duplicates };
  } catch (err) {
    if (reservationId) {
      await admin.rpc("finalize_radar_credit_reservation", {
        p_reservation_id: reservationId,
        p_consumed: 0,
      });
    }
    await finishRun(ctx.supabase, run.id, {
      accountId: ctx.accountId,
      resultsCount: 0,
      savedCount: 0,
      status: "failed",
      errorMessage: err instanceof Error ? err.message : "Busca automatica falhou.",
    });
    throw err;
  }
}

async function enforceAutomaticSearchRateLimit(
  admin: ReturnType<typeof supabaseAdmin>,
  accountId: string,
) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await admin
    .from("radar_usage_events")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("event_type", "automatic_search")
    .gte("created_at", since);
  if (error) throw error;
  if (hasReachedRadarSearchRateLimit(count ?? 0)) {
    throw new RadarError(
      "Limite de 10 pesquisas por hora atingido. Aguarde antes de tentar novamente.",
      { status: 429, code: "radar_rate_limit" },
    );
  }
}

export function hasReachedRadarSearchRateLimit(searchesLastHour: number) {
  return searchesLastHour >= 10;
}

export async function updateProspect(
  ctx: AccountContext,
  prospectId: string,
  input: Record<string, unknown>,
): Promise<RadarProspect> {
  const allowed = [
    "business_name",
    "contact_name",
    "phone",
    "whatsapp",
    "email",
    "instagram",
    "website",
    "niche",
    "city",
    "region",
    "address",
    "notes",
    "next_follow_up_at",
  ] as const;
  const patch: Record<string, string | null> = {};
  for (const key of allowed) {
    if (key in input) patch[key] = asNullableString(input[key]);
  }

  if ("stage_id" in input) {
    const stageId = asString(input.stage_id);
    if (!stageId) throw new RadarError("Etapa invalida.");
    const stage = await getStage(ctx.supabase, ctx.accountId, stageId);
    patch.stage_id = stage.id;
    if (normalizeLabel(stage.name) === "descartado") {
      patch.discarded_at = new Date().toISOString();
    } else {
      patch.discarded_at = null;
    }
  }

  if (Object.keys(patch).length === 0) {
    throw new RadarError("Nenhuma alteracao enviada.");
  }

  const before = await getProspect(ctx.supabase, ctx.accountId, prospectId);
  const { data, error } = await ctx.supabase
    .from("radar_prospects")
    .update(patch)
    .eq("id", prospectId)
    .eq("account_id", ctx.accountId)
    .select()
    .single();
  if (error) throw error;

  const prospect = data as RadarProspect;
  if (patch.stage_id && before.stage_id !== patch.stage_id) {
    await recordActivity(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      prospectId,
      type: "stage_changed",
      title: "Etapa alterada",
      metadata: { from: before.stage_id, to: patch.stage_id },
    });
  }

  return prospect;
}

export async function recordProspectActivity(
  ctx: AccountContext,
  prospectId: string,
  input: { type?: unknown; title?: unknown; body?: unknown; metadata?: unknown },
) {
  await getProspect(ctx.supabase, ctx.accountId, prospectId);
  const type = normalizeActivityType(asString(input.type));
  const title = asString(input.title) || "Atividade registrada";
  const body = asNullableString(input.body);
  const metadata =
    input.metadata && typeof input.metadata === "object"
      ? (input.metadata as Record<string, unknown>)
      : {};

  if (type === "whatsapp_opened") {
    await ctx.supabase
      .from("radar_prospects")
      .update({ last_contacted_at: new Date().toISOString() })
      .eq("id", prospectId)
      .eq("account_id", ctx.accountId);
  }

  return recordActivity(ctx.supabase, {
    accountId: ctx.accountId,
    userId: ctx.userId,
    prospectId,
    type,
    title,
    body,
    metadata,
  });
}

export async function convertProspect(
  ctx: AccountContext,
  prospectId: string,
  input: {
    pipelineId?: unknown;
    stageId?: unknown;
    value?: unknown;
    currency?: unknown;
  },
) {
  const prospect = await getProspect(ctx.supabase, ctx.accountId, prospectId);
  if (prospect.converted_deal_id) {
    throw new RadarError("Este prospect ja foi convertido.", {
      status: 409,
      code: "already_converted",
    });
  }

  const phone = prospect.phone || prospect.whatsapp;
  if (!phone) {
    throw new RadarError(
      "Adicione um telefone ou WhatsApp antes de converter em contato.",
    );
  }

  let contactId = await resolveContact(ctx.supabase, ctx, prospect, phone);
  if (!contactId) {
    contactId = await createContact(ctx.supabase, ctx, prospect, phone);
  }

  const dealTarget = await resolveDealTarget(ctx.supabase, {
    pipelineId: asString(input.pipelineId),
    stageId: asString(input.stageId),
  });

  const { data: deal, error: dealError } = await ctx.supabase
    .from("deals")
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      pipeline_id: dealTarget.pipelineId,
      stage_id: dealTarget.stageId,
      contact_id: contactId,
      title: `${prospect.business_name} - Radar`,
      value: 0,
      currency: asString(input.currency) || DEFAULT_CURRENCY,
      notes: [
        "Convertido pelo DOMINA Radar.",
        prospect.ai_summary,
        prospect.notes,
      ]
        .filter(Boolean)
        .join("\n\n"),
      status: "open",
    })
    .select("id")
    .single();
  if (dealError) throw dealError;

  const requestedValue = Number(input.value) || 0;
  if (hasMinRole(ctx.role, "admin")) {
    const { error: financialError } = await ctx.supabase
      .from("deal_financials")
      .upsert(
        {
          deal_id: deal.id,
          account_id: ctx.accountId,
          value: requestedValue,
          currency: asString(input.currency) || DEFAULT_CURRENCY,
        },
        { onConflict: "deal_id" },
      );
    if (financialError) {
      await ctx.supabase.from("deals").delete().eq("id", deal.id);
      throw financialError;
    }
  }

  const convertedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await ctx.supabase
    .from("radar_prospects")
    .update({
      converted_contact_id: contactId,
      converted_deal_id: deal.id,
      converted_at: convertedAt,
    })
    .eq("id", prospectId)
    .eq("account_id", ctx.accountId)
    .select()
    .single();
  if (updateError) throw updateError;

  await Promise.all([
    recordActivity(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      prospectId,
      type: "converted",
      title: "Prospect convertido",
      body: "Contato e negocio criados no CRM.",
      metadata: { contactId, dealId: deal.id },
    }),
    recordUsage(ctx.supabase, ctx, "convert"),
  ]);

  // Part 3 attribution is intentionally best-effort and feature-gated in the
  // database. Radar conversion must keep working for Base accounts, while an
  // Advanced Analytics account receives a 100%-confidence source reference.
  const { error: attributionError } = await ctx.supabase.rpc(
    "record_deal_attribution",
    {
      target_deal_id: deal.id,
      target_source_type: "radar",
      target_source_id: prospect.id,
      target_channel_key: null,
      target_evidence_type: "radar_conversion_reference",
      target_confidence: 100,
      target_evidence: { converted_at: convertedAt },
    },
  );
  if (attributionError) {
    console.warn("[radar] deal attribution was not recorded:", {
      dealId: deal.id,
      code: attributionError.code,
    });
  }

  return { prospect: updated as RadarProspect, contactId, dealId: deal.id };
}

export async function generateRadarScript(
  ctx: AccountContext,
  input: {
    prospectId?: unknown;
    kind?: unknown;
    objective?: unknown;
  },
): Promise<RadarAiScript> {
  const kind = normalizeScriptKind(asString(input.kind));
  const objective = asString(input.objective);
  const prospectId = asString(input.prospectId);
  const prospect = prospectId
    ? await getProspect(ctx.supabase, ctx.accountId, prospectId)
    : null;

  const fallback = buildFallbackScript({ kind, objective, prospect });
  let content = fallback;

  const config = await loadAiConfig(ctx.supabase, ctx.accountId, {
    requireActive: false,
  }).catch(() => null);

  if (config) {
    const systemPrompt =
      "Voce cria scripts comerciais curtos para WhatsApp em portugues do Brasil. Seja claro, humano, consultivo e sem promessas exageradas.";
    const messages: ChatMessage[] = [
      {
        role: "user",
        content: [
          `Tipo de script: ${kind}`,
          objective ? `Objetivo: ${objective}` : null,
          prospect
            ? `Prospect: ${prospect.business_name}. Nicho: ${prospect.niche ?? "nao informado"}. Cidade: ${prospect.city ?? "nao informada"}. Resumo: ${prospect.ai_summary ?? "sem resumo"}.`
            : "Sem prospect especifico.",
          "Gere uma mensagem pronta para copiar e colar. Maximo 650 caracteres.",
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ];
    const result = await generateReply({ config, systemPrompt, messages });
    if (result.text) content = result.text;
  }

  const { data, error } = await ctx.supabase
    .from("radar_ai_scripts")
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      prospect_id: prospect?.id ?? null,
      kind,
      title: scriptTitle(kind, prospect),
      content,
    })
    .select()
    .single();
  if (error) throw error;

  await Promise.all([
    prospect
      ? recordActivity(ctx.supabase, {
          accountId: ctx.accountId,
          userId: ctx.userId,
          prospectId: prospect.id,
          type: "script_generated",
          title: "Script gerado",
          body: content,
        })
      : Promise.resolve(null),
    recordUsage(ctx.supabase, ctx, "ai_script"),
  ]);

  return data as RadarAiScript;
}

async function ensureRadarStages(db: DB, accountId: string): Promise<RadarStage[]> {
  const { data, error } = await db
    .from("radar_stages")
    .select("*")
    .eq("account_id", accountId)
    .order("position", { ascending: true });
  if (error) throw error;
  if (data && data.length > 0) return data as RadarStage[];

  const { error: insertError } = await db.from("radar_stages").insert(
    RADAR_DEFAULT_STAGES.map((stage) => ({
      account_id: accountId,
      name: stage.name,
      color: stage.color,
      position: stage.position,
      is_default: true,
    })),
  );
  if (insertError && !isUniqueViolation(insertError)) throw insertError;

  const { data: seeded, error: seededError } = await db
    .from("radar_stages")
    .select("*")
    .eq("account_id", accountId)
    .order("position", { ascending: true });
  if (seededError) throw seededError;
  return (seeded ?? []) as RadarStage[];
}

async function listProspects(db: DB, accountId: string): Promise<RadarProspect[]> {
  const { data, error } = await db
    .from("radar_prospects")
    .select("*")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as RadarProspect[];
}

async function listRuns(db: DB, accountId: string): Promise<RadarDiscoveryRun[]> {
  const { data, error } = await db
    .from("radar_discovery_runs")
    .select("*")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw error;
  return (data ?? []) as RadarDiscoveryRun[];
}

async function listCandidates(
  db: DB,
  accountId: string,
): Promise<RadarDiscoveryCandidate[]> {
  const { data, error } = await db
    .from("radar_discovery_candidates")
    .select("*")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(80);
  if (error) throw error;
  return (data ?? []) as RadarDiscoveryCandidate[];
}

async function listScripts(db: DB, accountId: string): Promise<RadarAiScript[]> {
  const { data, error } = await db
    .from("radar_ai_scripts")
    .select("*")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  return (data ?? []) as RadarAiScript[];
}

async function listPipelines(db: DB): Promise<RadarPipelineOption[]> {
  const { data, error } = await db
    .from("pipelines")
    .select("id, name")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RadarPipelineOption[];
}

async function listPipelineStages(db: DB): Promise<RadarPipelineStageOption[]> {
  const { data, error } = await db
    .from("pipeline_stages")
    .select("id, pipeline_id, name, position")
    .order("position", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RadarPipelineStageOption[];
}

async function createRun(
  db: DB,
  input: {
    accountId: string;
    userId: string;
    mode: string;
    sourceProvider: string;
    niche: string | null;
    location: string | null;
    targetCount: number;
    status: string;
    requestedFields?: Record<string, unknown>;
  },
): Promise<RadarDiscoveryRun> {
  const { data, error } = await db
    .from("radar_discovery_runs")
    .insert({
      account_id: input.accountId,
      user_id: input.userId,
      mode: input.mode,
      source_provider: input.sourceProvider,
      query_niche: input.niche,
      query_location: input.location,
      target_count: input.targetCount,
      status: input.status,
      requested_fields: input.requestedFields ?? {},
    })
    .select()
    .single();
  if (error) throw error;
  return data as RadarDiscoveryRun;
}

async function finishRun(
  db: DB,
  runId: string,
  input: {
    accountId: string;
    resultsCount: number;
    savedCount: number;
    status: string;
    errorMessage?: string;
  },
): Promise<RadarDiscoveryRun> {
  const { data, error } = await db
    .from("radar_discovery_runs")
    .update({
      status: input.status,
      results_count: input.resultsCount,
      saved_count: input.savedCount,
      error_message: input.errorMessage ?? null,
      completed_at: new Date().toISOString(),
    })
    .eq("id", runId)
    .eq("account_id", input.accountId)
    .select()
    .single();
  if (error) throw error;
  return data as RadarDiscoveryRun;
}

async function insertProspect(
  db: DB,
  payload: Record<string, unknown>,
): Promise<RadarProspect> {
  const { data, error } = await db
    .from("radar_prospects")
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data as RadarProspect;
}

async function insertCandidate(
  db: DB,
  draft: PlacesProspectDraft,
  input: {
    accountId: string;
    runId: string;
    prospectId: string | null;
    status: "saved" | "duplicate";
  },
): Promise<RadarDiscoveryCandidate> {
  const { data, error } = await db
    .from("radar_discovery_candidates")
    .insert({
      account_id: input.accountId,
      run_id: input.runId,
      prospect_id: input.prospectId,
      business_name: draft.business_name,
      contact_name: draft.contact_name,
      niche: draft.niche,
      city: draft.city,
      region: draft.region,
      country: draft.country,
      phone: draft.phone,
      whatsapp: draft.whatsapp,
      email: draft.email,
      instagram: draft.instagram,
      website: draft.website,
      address: draft.address,
      source_type: draft.source_type,
      source_url: draft.source_url,
      source_external_id: draft.source_external_id,
      source_payload: draft.source_payload,
      confidence_score: draft.confidence_score,
      ai_summary: draft.ai_summary,
      suggested_message: draft.suggested_message,
      status: input.status,
    })
    .select()
    .single();
  if (error) throw error;
  return data as RadarDiscoveryCandidate;
}

async function recordActivity(
  db: DB,
  input: {
    accountId: string;
    userId: string;
    prospectId?: string | null;
    runId?: string | null;
    type: string;
    title: string;
    body?: string | null;
    metadata?: Record<string, unknown>;
  },
) {
  const { data, error } = await db
    .from("radar_activities")
    .insert({
      account_id: input.accountId,
      user_id: input.userId,
      prospect_id: input.prospectId ?? null,
      run_id: input.runId ?? null,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      metadata: input.metadata ?? {},
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function recordUsage(
  db: DB,
  ctx: AccountContext,
  eventType: string,
  quantity = 1,
) {
  const { error } = await db.from("radar_usage_events").insert({
    account_id: ctx.accountId,
    user_id: ctx.userId,
    event_type: eventType,
    quantity,
  });
  if (error) throw error;
}

function prospectInputToInsert(
  input: ProspectInput,
  options: {
    accountId: string;
    userId: string;
    stageId: string;
    sourceType: "manual" | "import";
    runId?: string;
  },
) {
  const businessName = asString(input.business_name);
  if (!businessName) throw new RadarError("Informe o nome da empresa.");

  return {
    account_id: options.accountId,
    user_id: options.userId,
    assigned_to: options.userId,
    stage_id: options.stageId,
    business_name: businessName,
    contact_name: asNullableString(input.contact_name),
    phone: asNullableString(input.phone),
    whatsapp: asNullableString(input.whatsapp) || asNullableString(input.phone),
    email: asNullableString(input.email),
    instagram: normalizeInstagram(asNullableString(input.instagram)),
    website: normalizeWebsite(asNullableString(input.website)),
    niche: asNullableString(input.niche),
    city: asNullableString(input.city),
    region: asNullableString(input.region),
    address: asNullableString(input.address),
    notes: asNullableString(input.notes),
    source_type: options.sourceType,
    source_label: options.sourceType === "import" ? "Importacao" : "Manual",
    source_run_id: options.runId ?? null,
    confidence_score: options.sourceType === "import" ? 60 : 50,
    ai_summary: null,
    suggested_message: null,
  };
}

function parseProspectImport(
  text: string,
  defaults: { niche: string; city: string },
): ProspectInput[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line, index) => {
      if (index !== 0) return true;
      return !/^(nome|empresa|business|lead)[,;\t]/i.test(line);
    })
    .map((line) => {
      const delimiter = line.includes("\t")
        ? "\t"
        : line.includes(";")
          ? ";"
          : ",";
      const [business_name, phone, instagram, website, city, niche] = line
        .split(delimiter)
        .map((part) => part.trim());
      return {
        business_name,
        phone,
        instagram,
        website,
        city: city || defaults.city,
        niche: niche || defaults.niche,
      };
    })
    .filter((row) => asString(row.business_name));
}

async function getProspect(
  db: DB,
  accountId: string,
  prospectId: string,
): Promise<RadarProspect> {
  const { data, error } = await db
    .from("radar_prospects")
    .select("*")
    .eq("id", prospectId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new RadarError("Prospect nao encontrado.", { status: 404 });
  return data as RadarProspect;
}

async function getStage(
  db: DB,
  accountId: string,
  stageId: string,
): Promise<RadarStage> {
  const { data, error } = await db
    .from("radar_stages")
    .select("*")
    .eq("id", stageId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new RadarError("Etapa nao encontrada.", { status: 404 });
  return data as RadarStage;
}

async function resolveContact(
  db: DB,
  ctx: AccountContext,
  prospect: RadarProspect,
  phone: string,
): Promise<string | null> {
  const byPhone = await findExistingContact(db, ctx.accountId, phone);
  if (byPhone) return byPhone.id;

  if (prospect.email) {
    const { data } = await db
      .from("contacts")
      .select("id")
      .eq("account_id", ctx.accountId)
      .ilike("email", prospect.email)
      .maybeSingle();
    if (data?.id) return data.id as string;
  }

  return null;
}

async function createContact(
  db: DB,
  ctx: AccountContext,
  prospect: RadarProspect,
  phone: string,
): Promise<string> {
  const { data, error } = await db
    .from("contacts")
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      phone,
      name: prospect.contact_name || prospect.business_name,
      email: prospect.email,
      company: prospect.business_name,
    })
    .select("id")
    .single();

  if (error) {
    if (isUniqueViolation(error)) {
      const existing = await findExistingContact(db, ctx.accountId, phone);
      if (existing) return existing.id;
    }
    throw error;
  }

  return data.id as string;
}

async function resolveDealTarget(
  db: DB,
  input: { pipelineId: string; stageId: string },
): Promise<{ pipelineId: string; stageId: string }> {
  if (input.pipelineId && input.stageId) {
    const { data, error } = await db
      .from("pipeline_stages")
      .select("id, pipeline_id")
      .eq("id", input.stageId)
      .eq("pipeline_id", input.pipelineId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new RadarError("Funil ou etapa de destino invalidos.");
    return { pipelineId: input.pipelineId, stageId: input.stageId };
  }

  const pipelines = await listPipelines(db);
  const firstPipeline = pipelines[0];
  if (!firstPipeline) {
    throw new RadarError("Crie um funil antes de converter prospects.");
  }

  const stages = (await listPipelineStages(db)).filter(
    (stage) => stage.pipeline_id === firstPipeline.id,
  );
  const firstStage = stages[0];
  if (!firstStage) {
    throw new RadarError("Crie uma etapa no funil antes de converter prospects.");
  }
  return { pipelineId: firstPipeline.id, stageId: firstStage.id };
}

function buildFallbackScript(args: {
  kind: RadarScriptKind;
  objective: string;
  prospect: RadarProspect | null;
}): string {
  const company = args.prospect?.business_name ?? "sua empresa";
  const niche = args.prospect?.niche ?? "seu segmento";
  if (args.kind === "follow_up") {
    return `Oi, tudo bem? Passando para retomar nossa conversa sobre a ${company}. Pensei em uma forma simples de organizar atendimento, prospeccao e follow-up para ${niche}. Faz sentido eu te mostrar em poucos minutos?`;
  }
  if (args.kind === "agendamento") {
    return `Oi! Se fizer sentido para a ${company}, posso te mostrar rapidamente como o DOMINA CRM ajuda a transformar contatos em oportunidades com WhatsApp e funil. Qual melhor horario para uma conversa curta?`;
  }
  if (args.kind === "reativacao") {
    return `Oi, tudo bem? Talvez nao fosse o melhor momento antes, entao volto com algo bem direto: se a ${company} quiser organizar leads e follow-up sem perder conversas no WhatsApp, posso te mostrar uma ideia pratica.`;
  }
  return `Oi, tudo bem? Vi a ${company} e achei que faria sentido conversar. Tenho ajudado empresas de ${niche} a organizar atendimento, prospeccao e follow-up em um CRM com WhatsApp. Posso te mostrar uma ideia rapida?`;
}

function scriptTitle(kind: RadarScriptKind, prospect: RadarProspect | null) {
  const labels: Record<RadarScriptKind, string> = {
    abertura: "Abertura",
    follow_up: "Follow-up",
    reativacao: "Reativacao",
    agendamento: "Agendamento",
    personalizado: "Personalizado",
  };
  return prospect
    ? `${labels[kind]} - ${prospect.business_name}`
    : labels[kind];
}

function normalizeScriptKind(value: string): RadarScriptKind {
  if (
    value === "abertura" ||
    value === "follow_up" ||
    value === "reativacao" ||
    value === "agendamento" ||
    value === "personalizado"
  ) {
    return value;
  }
  return "abertura";
}

function normalizeActivityType(value: string): string {
  const allowed = new Set([
    "created",
    "automatic_search",
    "manual_search",
    "import",
    "stage_changed",
    "note",
    "whatsapp_opened",
    "instagram_opened",
    "discarded",
    "restored",
    "converted",
    "script_generated",
  ]);
  return allowed.has(value) ? value : "note";
}

function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNullableString(value: unknown): string | null {
  const text = asString(value);
  return text || null;
}

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const next = Number(value);
  if (!Number.isFinite(next)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(next)));
}

function normalizeInstagram(value: string | null): string | null {
  if (!value) return null;
  return value.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "");
}

function normalizeWebsite(value: string | null): string | null {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value}`;
}
