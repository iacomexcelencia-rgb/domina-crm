export const RADAR_DEFAULT_STAGES = [
  { name: "Encontrado", color: "#2563eb", position: 0 },
  { name: "Contatado", color: "#f59e0b", position: 1 },
  { name: "Respondeu", color: "#a855f7", position: 2 },
  { name: "Reuniao agendada", color: "#10b981", position: 3 },
  { name: "Descartado", color: "#ef4444", position: 4 },
] as const;

export type RadarSourceType = "manual" | "import" | "google_places";
export type RadarDiscoveryMode = "manual" | "import" | "automatic";
export type RadarDiscoveryStatus = "queued" | "running" | "completed" | "failed";
export type RadarCandidateStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "saved"
  | "duplicate";
export type RadarScriptKind =
  | "abertura"
  | "follow_up"
  | "reativacao"
  | "agendamento"
  | "personalizado";

export interface RadarStage {
  id: string;
  account_id: string;
  name: string;
  position: number;
  color: string;
  is_default: boolean;
  created_at: string;
}

export interface RadarDiscoveryRun {
  id: string;
  account_id: string;
  user_id: string | null;
  mode: RadarDiscoveryMode;
  source_provider: RadarSourceType;
  query_niche: string | null;
  query_location: string | null;
  target_count: number;
  status: RadarDiscoveryStatus;
  requested_fields: Record<string, unknown>;
  results_count: number;
  saved_count: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface RadarProspect {
  id: string;
  account_id: string;
  user_id: string | null;
  assigned_to: string | null;
  stage_id: string;
  business_name: string;
  contact_name: string | null;
  niche: string | null;
  city: string | null;
  region: string | null;
  country: string;
  phone: string | null;
  phone_normalized?: string | null;
  whatsapp: string | null;
  email: string | null;
  instagram: string | null;
  website: string | null;
  address: string | null;
  source_type: RadarSourceType;
  source_label: string | null;
  source_url: string | null;
  source_external_id: string | null;
  source_run_id: string | null;
  confidence_score: number;
  ai_summary: string | null;
  suggested_message: string | null;
  notes: string | null;
  last_contacted_at: string | null;
  next_follow_up_at: string | null;
  discarded_at: string | null;
  converted_contact_id: string | null;
  converted_deal_id: string | null;
  converted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RadarDiscoveryCandidate {
  id: string;
  account_id: string;
  run_id: string;
  prospect_id: string | null;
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
  source_type: RadarSourceType;
  source_url: string | null;
  source_external_id: string | null;
  source_payload: Record<string, unknown>;
  confidence_score: number;
  ai_summary: string | null;
  suggested_message: string | null;
  status: RadarCandidateStatus;
  created_at: string;
}

export interface RadarAiScript {
  id: string;
  account_id: string;
  user_id: string | null;
  prospect_id: string | null;
  kind: RadarScriptKind;
  title: string;
  content: string;
  created_at: string;
}

export interface RadarPipelineOption {
  id: string;
  name: string;
}

export interface RadarPipelineStageOption {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
}

export interface RadarCreditLedgerEntry {
  id: string;
  eventType:
    | "grant"
    | "reserve"
    | "consume"
    | "release"
    | "expire"
    | "refund"
    | "adjustment";
  creditDelta: number;
  balanceAfter: number;
  createdAt: string;
}

export interface RadarSnapshot {
  stages: RadarStage[];
  prospects: RadarProspect[];
  runs: RadarDiscoveryRun[];
  candidates: RadarDiscoveryCandidate[];
  scripts: RadarAiScript[];
  pipelines: RadarPipelineOption[];
  pipelineStages: RadarPipelineStageOption[];
  metrics: {
    totalProspects: number;
    automaticRuns: number;
    converted: number;
    contacted: number;
    pendingFollowUps: number;
  };
  capabilities: {
    googlePlacesConfigured: boolean;
    aiConfigured: boolean;
  };
  credits: {
    enabled: boolean;
    balance: number | null;
    lowBalance: boolean;
    ledger: RadarCreditLedgerEntry[];
  };
}
