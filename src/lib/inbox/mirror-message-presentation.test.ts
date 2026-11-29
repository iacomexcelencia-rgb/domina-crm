import { describe, expect, it } from 'vitest';
import { conversationListPreview, mirrorMessagePresentation } from './mirror-message-presentation';
import { messagePreviewText } from './conversation-preview';

const welcome = {
  content_type: 'text' as const,
  provider_payload: { message: { message: {
    protocolMessage: { type: 'REQUEST_WELCOME_MESSAGE' },
  } } },
};
const card = {
  content_type: 'text' as const,
  provider_payload: { message: { message: { buttonsMessage: {
    contentText: 'SERGIPE SUMMIT 2027', headerType: 'IMAGE',
    imageMessage: { url: 'https://provider.invalid/encrypted', mediaKey: 'do-not-render' },
    buttons: [{ buttonText: { displayText: 'Tenho interesse' }, type: 'RESPONSE' }],
  } } } },
};

describe('stored WhatsApp message presentation', () => {
  it('distinguishes welcome protocol events from a written customer message', () => {
    expect(mirrorMessagePresentation(welcome).kind).toBe('technical');
    expect(messagePreviewText(welcome)).toBe('Sinalização do WhatsApp');
    expect(mirrorMessagePresentation({ ...welcome, content_text: 'Quero informações' }))
      .toEqual({ kind: 'ordinary' });
  });

  it('recovers the historical Carlos card without exposing encrypted media or executing buttons', () => {
    expect(mirrorMessagePresentation(card)).toEqual({
      kind: 'buttons', body: 'SERGIPE SUMMIT 2027', title: null,
      footer: null, hasImage: true, buttons: ['Tenho interesse'],
    });
    expect(messagePreviewText(card)).toBe('SERGIPE SUMMIT 2027');
  });

  it('reads wrapped provider formats and numeric image headers', () => {
    const payload = { ephemeralMessage: { message: { buttonsMessage: {
      title: 'Título', contentText: 'Mensagem', footerText: 'Rodapé', headerType: 4,
      buttons: [{ buttonText: { displayText: 'Opção' } }],
    } } } };
    expect(mirrorMessagePresentation({ content_type: 'text', provider_payload: payload }))
      .toMatchObject({ kind: 'buttons', title: 'Título', footer: 'Rodapé', hasImage: true });
  });

  it('extracts actual button selections without overwriting existing customer text', () => {
    const message = { content_type: 'text' as const,
      provider_payload: { message: { buttonsResponseMessage: { selectedDisplayText: 'Tenho interesse' } } } };
    expect(mirrorMessagePresentation(message)).toEqual({ kind: 'button_reply', text: 'Tenho interesse' });
    expect(mirrorMessagePresentation({ ...message, content_text: 'Meu texto original' }).kind).toBe('ordinary');
  });

  it('handles malformed payloads and keeps ordinary text and media intact', () => {
    for (const provider_payload of [null, [], 'bad', 7, { message: [] }, { buttonsMessage: { buttons: [null, {}] } }]) {
      expect(() => mirrorMessagePresentation({ content_type: 'text', provider_payload })).not.toThrow();
    }
    expect(mirrorMessagePresentation({ content_type: 'image', provider_payload: welcome.provider_payload }).kind).toBe('ordinary');
    expect(mirrorMessagePresentation({ content_type: 'text', content_text: '[text]' }).kind).toBe('ordinary');
  });

  it('labels only exact legacy cached placeholders and keeps ordinary previews unchanged', () => {
    expect(conversationListPreview('[text]')).toBe('Atualização do WhatsApp · ver detalhes');
    expect(conversationListPreview('Meu texto [text]')).toBe('Meu texto [text]');
    expect(conversationListPreview(null)).toBe('Nenhuma mensagem ainda');
  });
});
