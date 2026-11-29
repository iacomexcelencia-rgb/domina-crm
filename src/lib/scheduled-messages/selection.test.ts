import { describe, expect, it } from 'vitest';
import { normalizeScheduledTemplate, previewScheduledText, scheduledAudience } from './selection';

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';

describe('scheduled message audience', () => {
  it('deduplicates selected contacts', () => {
    expect(scheduledAudience({ mode: 'manual', contactIds: [a, a, b] })).toMatchObject({
      p_mode: 'manual', p_contact_ids: [a, b],
    });
  });

  it('requires a valid selection for each mode', () => {
    expect(scheduledAudience({ mode: 'manual', contactIds: [] })).toBeNull();
    expect(scheduledAudience({ mode: 'tags', tagIds: ['bad-id'] })).toBeNull();
    expect(scheduledAudience({ mode: 'stages', pipelineId: a, stageIds: [] })).toBeNull();
    expect(scheduledAudience({ mode: 'all' })).toMatchObject({ p_mode: 'all' });
  });

  it('replaces every first-name token in the preview', () => {
    expect(previewScheduledText('Oi, {primeiro_nome}! Até logo, {primeiro_nome}.', 'Ana Maria'))
      .toBe('Oi, Ana! Até logo, Ana.');
    expect(previewScheduledText('Oi, {primeiro_nome}!', '')).toBe('Oi, você!');
  });

  it('accepts the intuitive {nome} alias and keeps the dispatcher marker canonical', () => {
    const body = 'Olá {nome}! Até logo, {primeiro_nome}. Olá outra vez, {nome}!';
    expect(normalizeScheduledTemplate(body))
      .toBe('Olá {primeiro_nome}! Até logo, {primeiro_nome}. Olá outra vez, {primeiro_nome}!');
    expect(previewScheduledText(body, 'Samuel T. Hipólito'))
      .toBe('Olá Samuel! Até logo, Samuel. Olá outra vez, Samuel!');
  });
});
