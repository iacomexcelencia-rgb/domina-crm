import type { RadarProspect } from "@/lib/radar/types";

const PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.googleMapsUri",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.primaryType",
  "places.types",
  "nextPageToken",
].join(",");

interface GoogleTextSearchResponse {
  places?: GooglePlace[];
  nextPageToken?: string;
  error?: { message?: string; status?: string };
}

interface GooglePlace {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  googleMapsUri?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  primaryType?: string;
  types?: string[];
}

export interface PlacesProspectDraft {
  business_name: string;
  contact_name: string | null;
  niche: string | null;
  city: string | null;
  region: string | null;
  country: string;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  instagram: string | null;
  website: string | null;
  address: string | null;
  source_type: "google_places";
  source_label: string;
  source_url: string | null;
  source_external_id: string | null;
  confidence_score: number;
  ai_summary: string;
  suggested_message: string;
  source_payload: Record<string, unknown>;
}

export class RadarPlacesError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    opts: { status?: number; code?: string } = {},
  ) {
    super(message);
    this.name = "RadarPlacesError";
    this.status = opts.status ?? 400;
    this.code = opts.code ?? "places_error";
  }
}

export function googlePlacesConfigured(): boolean {
  return Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());
}

export async function searchGooglePlacesProspects(args: {
  niche: string;
  location: string;
  targetCount: number;
}): Promise<PlacesProspectDraft[]> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) {
    throw new RadarPlacesError(
      "Configure GOOGLE_MAPS_API_KEY no ambiente para ativar a prospeccao automatica.",
      { status: 400, code: "google_places_not_configured" },
    );
  }

  const targetCount = Math.max(1, Math.min(60, Math.floor(args.targetCount)));
  const textQuery = `${args.niche} em ${args.location}`;
  const collected: GooglePlace[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 3 && collected.length < targetCount; page++) {
    const pageSize = Math.min(20, targetCount - collected.length);
    const body: Record<string, unknown> = {
      textQuery,
      languageCode: "pt-BR",
      regionCode: "BR",
      pageSize,
    };
    if (pageToken) body.pageToken = pageToken;

    const response = await fetch(PLACES_TEXT_SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": FIELD_MASK,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    }).catch((err: unknown) => {
      throw new RadarPlacesError(
        err instanceof Error
          ? err.message
          : "Falha de rede ao consultar Google Places.",
        { status: 502, code: "google_places_network" },
      );
    });

    const data = (await response.json().catch(() => null)) as
      | GoogleTextSearchResponse
      | null;

    if (!response.ok) {
      throw new RadarPlacesError(
        data?.error?.message ?? "Google Places recusou a busca.",
        { status: response.status, code: data?.error?.status ?? "google_places_http" },
      );
    }

    collected.push(...(data?.places ?? []));
    pageToken = data?.nextPageToken;
    if (!pageToken) break;
  }

  return collected.slice(0, targetCount).map((place) =>
    placeToProspectDraft(place, {
      niche: args.niche,
      location: args.location,
    }),
  );
}

function placeToProspectDraft(
  place: GooglePlace,
  context: { niche: string; location: string },
): PlacesProspectDraft {
  const businessName = place.displayName?.text?.trim() || "Empresa sem nome";
  const phone =
    place.internationalPhoneNumber?.trim() ||
    place.nationalPhoneNumber?.trim() ||
    null;
  const website = place.websiteUri?.trim() || null;
  const confidenceScore = scorePlace(place);
  const typeLabel =
    place.primaryType?.replaceAll("_", " ") ||
    place.types?.[0]?.replaceAll("_", " ") ||
    context.niche;

  return {
    business_name: businessName,
    contact_name: null,
    niche: context.niche,
    city: context.location,
    region: null,
    country: "Brasil",
    phone,
    whatsapp: phone,
    email: null,
    instagram: null,
    website,
    address: place.formattedAddress ?? null,
    source_type: "google_places",
    source_label: "Google Places",
    source_url: place.googleMapsUri ?? null,
    source_external_id: place.id ?? null,
    confidence_score: confidenceScore,
    ai_summary: `${businessName} foi encontrado automaticamente para "${context.niche}" em ${context.location}. Tipo identificado: ${typeLabel}.`,
    suggested_message: buildSuggestedMessage(businessName, context.niche),
    source_payload: {
      id: place.id,
      displayName: place.displayName,
      formattedAddress: place.formattedAddress,
      googleMapsUri: place.googleMapsUri,
      primaryType: place.primaryType,
      types: place.types,
      hasPhone: Boolean(phone),
      hasWebsite: Boolean(website),
    },
  };
}

function scorePlace(place: GooglePlace): number {
  let score = 45;
  if (place.displayName?.text) score += 15;
  if (place.formattedAddress) score += 10;
  if (place.googleMapsUri) score += 10;
  if (place.internationalPhoneNumber || place.nationalPhoneNumber) score += 15;
  if (place.websiteUri) score += 5;
  return Math.min(95, score);
}

function buildSuggestedMessage(businessName: string, niche: string): string {
  return `Oi, tudo bem? Vi a ${businessName} e achei que faria sentido conversar. Tenho ajudado empresas de ${niche} a organizar atendimento, prospeccao e follow-up em um CRM com WhatsApp. Posso te mostrar uma ideia rapida?`;
}

export function draftToInsert(
  draft: PlacesProspectDraft,
  args: {
    accountId: string;
    userId: string;
    stageId: string;
    runId: string;
  },
): Omit<RadarProspect, "id" | "phone_normalized" | "created_at" | "updated_at"> {
  return {
    account_id: args.accountId,
    user_id: args.userId,
    assigned_to: args.userId,
    stage_id: args.stageId,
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
    source_label: draft.source_label,
    source_url: draft.source_url,
    source_external_id: draft.source_external_id,
    source_run_id: args.runId,
    confidence_score: draft.confidence_score,
    ai_summary: draft.ai_summary,
    suggested_message: draft.suggested_message,
    notes: null,
    last_contacted_at: null,
    next_follow_up_at: null,
    discarded_at: null,
    converted_contact_id: null,
    converted_deal_id: null,
    converted_at: null,
  };
}
