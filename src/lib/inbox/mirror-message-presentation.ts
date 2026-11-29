import type { Message } from '@/types';

type StoredMessage = Pick<Message, 'content_text' | 'content_type'> &
  Partial<Pick<Message, 'provider_payload'>>;
type JsonRecord = Record<string, unknown>;
const record = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord : null;
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

export type MirrorMessagePresentation =
  | { kind: 'technical'; title: string; description: string; event?: 'message_edit' }
  | { kind: 'buttons'; title: string | null; body: string | null;
      footer: string | null; hasImage: boolean; buttons: string[] }
  | { kind: 'button_reply'; text: string }
  | { kind: 'ordinary' };

/** Read stored provider data only. Never execute actions, follow URLs or decode media keys. */
export function mirrorMessagePresentation(message: StoredMessage): MirrorMessagePresentation {
  const payload = record(message.provider_payload);
  const envelope = record(payload?.message);
  const candidates = [record(envelope?.message), envelope, payload];
  const bodies: JsonRecord[] = [];
  for (const candidate of candidates) {
    let body = candidate;
    for (let depth = 0; body && depth < 4; depth++) {
      bodies.push(body);
      const wrapper = record(body.ephemeralMessage) || record(body.viewOnceMessage) ||
        record(body.viewOnceMessageV2) || record(body.deviceSentMessage);
      body = record(wrapper?.message);
    }
  }
  for (const body of bodies) {
    const buttons = record(body.buttonsMessage);
    if (buttons) {
      return {
        kind: 'buttons', title: text(buttons.title),
        body: text(message.content_text) || text(buttons.contentText),
        footer: text(buttons.footerText),
        hasImage: Boolean(record(buttons.imageMessage) || buttons.headerType === 'IMAGE' || buttons.headerType === 4),
        buttons: Array.isArray(buttons.buttons) ? buttons.buttons.slice(0, 20)
          .map(value => text(record(record(value)?.buttonText)?.displayText))
          .filter((value): value is string => value !== null) : [],
      };
    }
    const reply = record(body.buttonsResponseMessage);
    const list = record(body.listResponseMessage);
    const selected = text(reply?.selectedDisplayText) || text(list?.title);
    if (selected && !text(message.content_text)) return { kind: 'button_reply', text: selected };
  }
  // A genuine written message must never be hidden just because context includes a protocol field.
  if (message.content_type !== 'text' || text(message.content_text)) return { kind: 'ordinary' };
  for (const body of bodies) {
    const encryptedType = record(body.secretEncryptedMessage)?.secretEncType;
    if (encryptedType === 'MESSAGE_EDIT' || encryptedType === 2) {
      return { kind: 'technical', event: 'message_edit', title: 'Edição de mensagem',
        description: 'O WhatsApp registrou uma edição. O texto editado não está disponível no DOMINA.' };
    }
    const protocol = record(body.protocolMessage);
    if (!protocol) continue;
    if (protocol.type === 'REQUEST_WELCOME_MESSAGE') {
      return { kind: 'technical', title: 'Sinalização do WhatsApp',
        description: 'Solicitação de boas-vindas. Este registro não contém uma mensagem escrita pelo cliente.' };
    }
    return { kind: 'technical', title: 'Atualização do WhatsApp',
      description: 'Registro técnico sem texto disponível. Não deve ser interpretado como uma nova fala do cliente.' };
  }
  return { kind: 'ordinary' };
}

/** Legacy cached summaries have no payload: describe them without inventing their content. */
export function conversationListPreview(value: string | null | undefined): string {
  if (value === '[text]') return 'Atualização do WhatsApp · ver detalhes';
  return value || 'Nenhuma mensagem ainda';
}
