import { describe, expect, it } from 'vitest'

import {
  LeadIntakeValidationError,
  parseLeadIntakeClassificationBody,
  parseLeadIntakeQueueParams,
} from './validation'

const QUEUE_ID = '11111111-1111-4111-8111-111111111111'
const PIPELINE_ID = '22222222-2222-4222-8222-222222222222'

describe('lead intake validation', () => {
  it('aceita classificação individual', () => {
    expect(
      parseLeadIntakeClassificationBody({
        queueId: QUEUE_ID,
        pipelineId: PIPELINE_ID,
      }),
    ).toEqual([{ queueId: QUEUE_ID, pipelineId: PIPELINE_ID }])
  })

  it('aceita classificação em lote e rejeita pendências repetidas', () => {
    expect(() =>
      parseLeadIntakeClassificationBody({
        items: [
          { queueId: QUEUE_ID, pipelineId: PIPELINE_ID },
          { queueId: QUEUE_ID, pipelineId: PIPELINE_ID },
        ],
      }),
    ).toThrow(LeadIntakeValidationError)
  })

  it('limita paginação da fila', () => {
    const params = new URLSearchParams({ limit: '900', offset: '20' })
    expect(parseLeadIntakeQueueParams(params)).toEqual({
      limit: 100,
      offset: 20,
    })
  })
})
