const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface AnalyticsGoalInput {
  month: string;
  pipelineId: string | null;
  assigneeId: string | null;
  revenueTarget: number;
  wonDealsTarget: number;
}

export class InvalidAnalyticsGoalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAnalyticsGoalError';
  }
}

function nullableUuid(value: unknown, label: string) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new InvalidAnalyticsGoalError(`${label} inválido.`);
  }
  return value;
}

export function parseAnalyticsGoalInput(value: unknown): AnalyticsGoalInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidAnalyticsGoalError('Dados da meta são obrigatórios.');
  }
  const input = value as Record<string, unknown>;
  if (typeof input.month !== 'string' || !MONTH_PATTERN.test(input.month)) {
    throw new InvalidAnalyticsGoalError('Mês da meta inválido.');
  }

  const revenueTarget = Number(input.revenueTarget);
  const wonDealsTarget = Number(input.wonDealsTarget);
  if (
    !Number.isFinite(revenueTarget) ||
    revenueTarget < 0 ||
    revenueTarget > 1_000_000_000_000
  ) {
    throw new InvalidAnalyticsGoalError('Meta de receita inválida.');
  }
  if (
    !Number.isSafeInteger(wonDealsTarget) ||
    wonDealsTarget < 0 ||
    wonDealsTarget > 1_000_000
  ) {
    throw new InvalidAnalyticsGoalError('Meta de negócios inválida.');
  }

  return {
    month: `${input.month}-01`,
    pipelineId: nullableUuid(input.pipelineId, 'Funil'),
    assigneeId: nullableUuid(input.assigneeId, 'Responsável'),
    revenueTarget: Math.round(revenueTarget * 100) / 100,
    wonDealsTarget,
  };
}
