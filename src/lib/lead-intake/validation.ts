import type { LeadIntakeClassification } from './types';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class LeadIntakeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeadIntakeValidationError';
  }
}

function parsePositiveInteger(
  value: string | null,
  fallback: number,
  maximum: number
) {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, maximum);
}

export function parseLeadIntakeQueueParams(searchParams: URLSearchParams) {
  return {
    limit: Math.max(
      1,
      parsePositiveInteger(searchParams.get('limit'), 25, 100)
    ),
    offset: parsePositiveInteger(searchParams.get('offset'), 0, 100_000),
  };
}

function parseClassification(value: unknown): LeadIntakeClassification {
  if (!value || typeof value !== 'object') {
    throw new LeadIntakeValidationError('Classificação inválida.');
  }

  const queueId = Reflect.get(value, 'queueId');
  const pipelineId = Reflect.get(value, 'pipelineId');
  if (
    typeof queueId !== 'string' ||
    !UUID_PATTERN.test(queueId) ||
    typeof pipelineId !== 'string' ||
    !UUID_PATTERN.test(pipelineId)
  ) {
    throw new LeadIntakeValidationError(
      'Informe uma pendência e um funil válidos.'
    );
  }

  return { queueId, pipelineId };
}

export function parseLeadIntakeClassificationBody(
  body: unknown
): LeadIntakeClassification[] {
  const bodyItems =
    body && typeof body === 'object' ? Reflect.get(body, 'items') : undefined;
  const rawItems: unknown[] = Array.isArray(bodyItems) ? bodyItems : [body];

  if (rawItems.length === 0) {
    throw new LeadIntakeValidationError(
      'Selecione ao menos um lead para classificar.'
    );
  }
  if (rawItems.length > 100) {
    throw new LeadIntakeValidationError(
      'Classifique no máximo 100 leads por vez.'
    );
  }

  const items = rawItems.map(parseClassification);
  if (new Set(items.map((item) => item.queueId)).size !== items.length) {
    throw new LeadIntakeValidationError(
      'A mesma pendência não pode ser classificada duas vezes.'
    );
  }
  return items;
}
