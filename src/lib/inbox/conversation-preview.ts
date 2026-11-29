import type { Message } from '@/types';
import { mirrorMessagePresentation } from './mirror-message-presentation';

export const LINKED_CONVERSATION_PREVIEW_LIMIT = 4;

const MEDIA_LABELS: Partial<Record<Message['content_type'], string>> = {
  image: 'Imagem',
  document: 'Documento',
  audio: 'Áudio',
  video: 'Vídeo',
  location: 'Localização',
  template: 'Modelo de mensagem',
  interactive: 'Resposta interativa',
};

export function messagePreviewText(
  message: Pick<Message, 'content_text' | 'content_type'> & Partial<Pick<Message, 'provider_payload'>>
) {
  const presentation = mirrorMessagePresentation(message);
  if (presentation.kind === 'technical') return presentation.title;
  if (presentation.kind === 'buttons') return presentation.body || presentation.title || 'Mensagem com botões';
  if (presentation.kind === 'button_reply') return presentation.text;
  const text = message.content_text?.trim();
  if (text) return text;
  return MEDIA_LABELS[message.content_type] ?? 'Mensagem sem texto';
}

export function chronologicalRecentMessages<
  T extends Pick<Message, 'created_at'>,
>(messages: T[], limit = LINKED_CONVERSATION_PREVIEW_LIMIT) {
  return [...messages]
    .sort((left, right) => left.created_at.localeCompare(right.created_at))
    .slice(-Math.max(0, limit));
}
