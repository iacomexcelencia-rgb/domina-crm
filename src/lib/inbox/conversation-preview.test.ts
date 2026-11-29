import { describe, expect, it } from 'vitest';
import {
  chronologicalRecentMessages,
  messagePreviewText,
} from './conversation-preview';

describe('linked conversation preview', () => {
  it('keeps only the four newest messages in chronological order', () => {
    const messages = [5, 2, 4, 1, 3].map((value) => ({
      id: String(value),
      created_at: `2026-10-27T10:0${value}:00.000Z`,
    }));

    expect(
      chronologicalRecentMessages(messages).map((item) => item.id)
    ).toEqual(['2', '3', '4', '5']);
  });

  it('prefers the caption and supplies a useful label for media', () => {
    expect(
      messagePreviewText({
        content_type: 'image',
        content_text: '  Criativo  ',
      })
    ).toBe('Criativo');
    expect(
      messagePreviewText({ content_type: 'audio', content_text: undefined })
    ).toBe('Áudio');
  });
});
