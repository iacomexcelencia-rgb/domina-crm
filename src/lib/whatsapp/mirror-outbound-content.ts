import type { AnyMessageContent } from '@whiskeysockets/baileys';

export interface MirrorOutboundContentInput {
  content_type: 'text' | 'image' | 'document' | 'audio';
  content_text: string | null;
  media_url: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
}

export function buildBaileysOutboundContent(
  job: MirrorOutboundContentInput
): AnyMessageContent {
  if (job.content_type === 'text') {
    if (!job.content_text?.trim()) throw new Error('Mensagem de texto vazia.');
    return { text: job.content_text.trim() };
  }
  if (!job.media_url || !/^https:\/\//i.test(job.media_url)) {
    throw new Error('Arquivo de midia invalido ou indisponivel.');
  }
  const media = { url: job.media_url };
  if (job.content_type === 'image') {
    return { image: media, caption: job.content_text?.trim() || undefined };
  }
  if (job.content_type === 'audio') {
    return {
      audio: media,
      mimetype: job.media_mime_type || 'audio/ogg; codecs=opus',
      ptt: true,
    };
  }
  return {
    document: media,
    mimetype: job.media_mime_type || 'application/octet-stream',
    fileName: job.media_filename || 'documento',
    caption: job.content_text?.trim() || undefined,
  };
}
