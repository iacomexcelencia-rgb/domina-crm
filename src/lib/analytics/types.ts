export type AnalyticsOrigin =
  | 'unknown'
  | 'radar'
  | 'campaign'
  | 'whatsapp'
  | 'manual'
  | 'import'
  | 'webchat'
  | 'instagram'
  | 'messenger'
  | 'email';

export interface AnalyticsFilters {
  from: string;
  to: string;
  pipelineId: string | null;
  assigneeId: string | null;
  origin: AnalyticsOrigin | null;
  channel: string | null;
}

export interface AnalyticsSummary {
  totalDeals: number;
  openDeals: number;
  wonDeals: number;
  lostDeals: number;
  openPipelineValue: number;
  wonRevenue: number;
  weightedForecast: number;
  averageCycleDays: number | null;
  stalledDeals: number;
  goalRevenueTarget: number;
  goalWonDealsTarget: number;
  averageFirstResponseMinutes: number | null;
  slaCompliancePercent: number | null;
  unansweredConversations: number;
}

export interface AnalyticsForecastStage {
  stageId: string;
  stageName: string;
  pipelineId: string;
  pipelineName: string;
  probability: number;
  dealCount: number;
  openValue: number;
  weightedValue: number;
}

export interface AnalyticsStageConversion {
  stageId: string;
  stageName: string;
  pipelineId: string;
  pipelineName: string;
  position: number;
  enteredDeals: number;
  advancedDeals: number;
  conversionPercent: number | null;
  averageHours: number | null;
}

export interface AnalyticsOutcome {
  status: 'won' | 'lost';
  reason: string;
  dealCount: number;
  value: number;
}

export interface AnalyticsPerformance {
  assigneeId: string | null;
  assigneeName: string;
  totalDeals: number;
  openDeals: number;
  wonDeals: number;
  lostDeals: number;
  wonRevenue: number;
  weightedForecast: number;
  averageCycleDays: number | null;
}

export interface AnalyticsOriginRow {
  origin: AnalyticsOrigin;
  dealCount: number;
  wonDeals: number;
  wonRevenue: number;
}

export interface AnalyticsChannelRow {
  channelKey: string;
  channelLabel: string;
  dealCount: number;
  wonDeals: number;
  wonRevenue: number;
}

export interface AnalyticsCampaign {
  campaignId: string;
  name: string;
  status: string;
  totalRecipients: number;
  delivered: number;
  read: number;
  replied: number;
  attributedWonDeals: number;
  attributedRevenue: number;
}

export interface AnalyticsGoal {
  id: string;
  month: string;
  pipelineId: string | null;
  pipelineName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  revenueTarget: number;
  wonDealsTarget: number;
}

export interface AnalyticsPayload {
  period: {
    from: string;
    to: string;
    timezone: string;
    slaMinutes: number;
    stalledAfterDays: number;
  };
  summary: AnalyticsSummary;
  forecast: {
    formula: string;
    stages: AnalyticsForecastStage[];
  };
  stageConversion: AnalyticsStageConversion[];
  outcomes: AnalyticsOutcome[];
  performance: AnalyticsPerformance[];
  origins: AnalyticsOriginRow[];
  channels: AnalyticsChannelRow[];
  radar: {
    prospects: number;
    convertedDeals: number;
    wonDeals: number;
    wonRevenue: number;
  };
  campaigns: AnalyticsCampaign[];
  goals: AnalyticsGoal[];
  filterOptions: {
    pipelines: Array<{ id: string; name: string }>;
    assignees: Array<{ id: string; name: string }>;
    origins: AnalyticsOrigin[];
    channels: Array<{ key: string; label: string }>;
  };
}
