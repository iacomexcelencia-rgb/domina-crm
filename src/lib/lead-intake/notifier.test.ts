import { describe, expect, it } from 'vitest';

import { shouldAutoOpenLeadIntake } from './notifier';

describe('shouldAutoOpenLeadIntake', () => {
  it('abre discretamente ao encontrar pendencias em uma conta com varios funis', () => {
    expect(
      shouldAutoOpenLeadIntake({
        currentTotal: 3,
        previousTotal: null,
        pipelineCount: 2,
        isQueuePage: false,
      })
    ).toBe(true);
  });

  it('nao abre quando existe somente um funil', () => {
    expect(
      shouldAutoOpenLeadIntake({
        currentTotal: 1,
        previousTotal: null,
        pipelineCount: 1,
        isQueuePage: false,
      })
    ).toBe(false);
  });

  it('reabre apenas quando chegam novas pendencias', () => {
    expect(
      shouldAutoOpenLeadIntake({
        currentTotal: 4,
        previousTotal: 3,
        pipelineCount: 2,
        isQueuePage: false,
      })
    ).toBe(true);
    expect(
      shouldAutoOpenLeadIntake({
        currentTotal: 3,
        previousTotal: 3,
        pipelineCount: 2,
        isQueuePage: false,
      })
    ).toBe(false);
  });

  it('nao sobrepoe a pagina dedicada da fila', () => {
    expect(
      shouldAutoOpenLeadIntake({
        currentTotal: 3,
        previousTotal: null,
        pipelineCount: 2,
        isQueuePage: true,
      })
    ).toBe(false);
  });
});
