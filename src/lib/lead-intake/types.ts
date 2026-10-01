export interface LeadIntakeContact {
  id: string;
  name: string | null;
  phone: string | null;
}

export interface LeadIntakeItem {
  id: string;
  contactId: string;
  conversationId: string | null;
  contact: LeadIntakeContact;
  latestMessageText: string | null;
  latestMessageAt: string;
  createdAt: string;
}

export interface LeadIntakePipeline {
  id: string;
  name: string;
}

export interface LeadIntakeQueueResponse {
  items: LeadIntakeItem[];
  pipelines: LeadIntakePipeline[];
  total: number;
  limit: number;
  offset: number;
}

export interface LeadIntakeClassification {
  queueId: string;
  pipelineId: string;
}

export interface LeadIntakeClassificationResult {
  queueId: string;
  pipelineId: string;
  dealId: string;
}

export interface FirstInboundLeadResult {
  action: 'disabled' | 'associated' | 'recently_closed' | 'created' | 'queued';
  deal_id?: string;
  queue_id?: string;
  reason?:
    | 'manual_mode'
    | 'no_pipeline'
    | 'multiple_pipelines'
    | 'connection_not_routed';
}
