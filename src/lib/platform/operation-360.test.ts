import { describe, expect, it } from 'vitest';
import {
  operationTargetPath,
  operationWindow,
  waitingForHuman,
} from './operation-360';

describe('Operação 360 signals', () => {
  it('uses midnight in Fortaleza for the daily summary', () => {
    expect(operationWindow(new Date('2026-11-20T02:59:59Z'))).toMatchObject({
      date: '2026-11-19',
      startOfDay: '2026-11-19T03:00:00.000Z',
    });
    expect(operationWindow(new Date('2026-11-20T03:00:00Z')).startOfDay).toBe(
      '2026-11-20T03:00:00.000Z'
    );
  });

  it('keeps a conversation only after the wait and until a human reply arrives', () => {
    const cutoff = '2026-11-20T13:30:00Z';
    expect(
      waitingForHuman('2026-11-20T13:29:00Z', '2026-11-20T13:11:00Z', cutoff)
    ).toBe(true);
    expect(
      waitingForHuman('2026-11-20T13:29:00Z', '2026-11-20T13:31:00Z', cutoff)
    ).toBe(false);
    expect(waitingForHuman('2026-11-20T13:31:00Z', undefined, cutoff)).toBe(
      false
    );
  });

  it('builds exact thread and opportunity destinations after a company switch', () => {
    expect(operationTargetPath({ kind: 'conversation', id: 'thread' })).toBe(
      '/inbox?c=thread'
    );
    expect(
      operationTargetPath({ kind: 'deal', pipelineId: 'funnel', id: 'deal' })
    ).toBe('/pipelines?pipeline=funnel&deal=deal');
  });
});
