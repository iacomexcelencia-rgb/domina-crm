interface LeadIntakeAutoOpenInput {
  currentTotal: number;
  previousTotal: number | null;
  pipelineCount: number;
  isQueuePage: boolean;
}

export function shouldAutoOpenLeadIntake({
  currentTotal,
  previousTotal,
  pipelineCount,
  isQueuePage,
}: LeadIntakeAutoOpenInput) {
  if (isQueuePage || pipelineCount <= 1 || currentTotal <= 0) return false;
  if (previousTotal === null) return true;
  return currentTotal > previousTotal;
}
