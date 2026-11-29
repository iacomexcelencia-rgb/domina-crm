'use client';

import { useState, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import type { Message, MessageReaction } from '@/types';
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  FileText,
  MapPin,
  LayoutTemplate,
  ImageOff,
  CornerDownLeft,
  Smartphone,
} from 'lucide-react';
import { format } from 'date-fns';
import { ReplyQuote } from './reply-quote';
import { MessageReactions } from './message-reactions';
import { AiAudioTranscription } from './ai-audio-transcription';
import { chatMediaViewUrl } from '@/lib/storage/chat-media';
import { mirrorMessagePresentation } from '@/lib/inbox/mirror-message-presentation';

interface MessageBubbleProps {
  message: Message;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  reactions?: MessageReaction[];
  currentUserId?: string;
  onToggleReaction?: (emoji: string) => void;
}

function StatusIcon({ status }: { status: Message['status'] }) {
  switch (status) {
    case 'sending':
      return <Clock className="text-muted-foreground h-3 w-3" />;
    case 'sent':
      return <Check className="text-muted-foreground h-3 w-3" />;
    case 'delivered':
      return <CheckCheck className="text-muted-foreground h-3 w-3" />;
    case 'read':
      return <CheckCheck className="h-3 w-3 text-blue-400" />;
    case 'failed':
      return <XCircle className="h-3 w-3 text-red-400" />;
    default:
      return null;
  }
}

function MediaUnavailable({ label }: { label: string }) {
  return (
    <div className="bg-muted/40 text-muted-foreground flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
      <ImageOff className="text-muted-foreground h-4 w-4 shrink-0" />
      <span>{label} unavailable</span>
    </div>
  );
}

function MediaImage({ url, alt }: { url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadImage = useCallback(async () => {
    if (!url) return;

    // Proxy URLs need auth fetch to create blob URL
    if (url.startsWith('/api/whatsapp/media/')) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Failed to load media');
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        setSrc(blobUrl);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    } else {
      setSrc(url);
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    loadImage();
    return () => {
      if (src?.startsWith('blob:')) {
        URL.revokeObjectURL(src);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadImage]);

  if (error) {
    return (
      <div className="bg-muted flex h-40 w-60 items-center justify-center rounded-lg">
        <ImageOff className="text-muted-foreground h-8 w-8" />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="bg-muted flex h-40 w-60 items-center justify-center rounded-lg">
        <div className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
      </div>
    );
  }

  return (
    <a
      href={src ?? undefined}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Abrir imagem em tamanho completo"
      title="Abrir imagem em tamanho completo"
    >
      <img
        src={src ?? ''}
        alt={alt}
        className="max-h-64 max-w-60 cursor-zoom-in rounded-lg object-cover"
        onError={() => setError(true)}
      />
    </a>
  );
}

function MessageContent({ message }: { message: Message }) {
  const mediaUrl = chatMediaViewUrl(message.media_url);
  const presentation = mirrorMessagePresentation(message);
  if (presentation.kind === 'buttons') {
    return (
      <div className="min-w-0 space-y-2" aria-label="Mensagem com botões">
        <span className="block text-xs font-medium opacity-80">
          {presentation.hasImage ? 'Cartão com imagem e botões' : 'Mensagem com botões'}
        </span>
        {presentation.title && <p className="text-sm font-semibold break-words">{presentation.title}</p>}
        {presentation.body && <p className="text-sm break-words whitespace-pre-wrap">{presentation.body}</p>}
        {presentation.footer && <p className="text-xs break-words opacity-80">{presentation.footer}</p>}
        {presentation.buttons.length > 0 && (
          <ul aria-label="Botões presentes na mensagem" className="space-y-1 border-t border-current/20 pt-2">
            {presentation.buttons.map((label, index) => (
              <li key={index} className="rounded-md border border-current/25 px-3 py-1.5 text-center text-sm">{label}</li>
            ))}
          </ul>
        )}
        <p className="text-[10px] opacity-70">Visualização do cartão recebido; os botões não enviam respostas por aqui.</p>
      </div>
    );
  }
  if (presentation.kind === 'button_reply') {
    return <div><span className="block text-[10px] opacity-70">Resposta a um botão</span>
      <p className="text-sm break-words whitespace-pre-wrap">{presentation.text}</p></div>;
  }
  switch (message.content_type) {
    case 'text':
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.content_text || 'Conteúdo desta mensagem indisponível.'}
        </p>
      );

    case 'image':
      return (
        <div>
          {message.media_url ? (
            <MediaImage url={mediaUrl} alt="Imagem compartilhada" />
          ) : (
            <MediaUnavailable label="Imagem" />
          )}
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'video':
      return (
        <div>
          {message.media_url ? (
            <video
              src={mediaUrl}
              controls
              className="max-h-64 max-w-60 rounded-lg"
            />
          ) : (
            <MediaUnavailable label="Video" />
          )}
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'audio':
      return (
        <div>
          {message.media_url ? (
            <audio src={mediaUrl} controls className="max-w-60" />
          ) : (
            <MediaUnavailable label="Audio" />
          )}
          <AiAudioTranscription messageId={message.id} />
        </div>
      );

    case 'document': {
      // A document's caption is message text, not its filename. Keeping the
      // whole caption in a nowrap link both hid paragraphs and widened the thread.
      let filename = message.media_filename?.trim();
      if (!filename && message.media_url) {
        try {
          const url = new URL(message.media_url, 'https://local.invalid');
          const path = url.pathname === '/api/storage/chat-media'
            ? url.searchParams.get('path') || '' : url.pathname;
          const candidate = decodeURIComponent(path.split('/').at(-1) || '');
          if (/\.[a-z0-9]{1,10}$/i.test(candidate)) filename = candidate;
        } catch { /* An unavailable name must not hide an otherwise valid caption. */ }
      }
      const label = filename || 'Arquivo anexado';
      const caption = message.content_text?.trim();
      if (!message.media_url) {
        return (
          <div className="min-w-0 max-w-full">
            <MediaUnavailable label={label} />
            {caption && caption !== label && (
              <p className="mt-1 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
                {message.content_text}
              </p>
            )}
          </div>
        );
      }
      return (
        <div className="min-w-0 max-w-full">
          <a
            href={mediaUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Abrir arquivo: ${label}`}
            className="bg-muted/50 hover:bg-muted flex min-w-0 max-w-full items-center gap-2 rounded-lg px-3 py-2 text-sm"
          >
            <FileText className="text-muted-foreground h-5 w-5 shrink-0" />
            <span className="min-w-0 truncate">{label}</span>
          </a>
          {caption && caption !== label && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
              {message.content_text}
            </p>
          )}
        </div>
      );
    }

    case 'template':
      return (
        <div>
          <span className="bg-primary/20 text-primary mb-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium">
            <LayoutTemplate className="h-3 w-3" />
            Template
          </span>
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'location':
      return (
        <div className="flex items-center gap-2 text-sm">
          <MapPin className="text-muted-foreground h-4 w-4 shrink-0" />
          <span>{message.content_text || 'Location shared'}</span>
        </div>
      );

    case 'interactive': {
      // Customer tapped a reply button or list row on a message the bot
      // sent. We show the tapped option's title (already in content_text,
      // set by parseMessageContent in the webhook) with a small affordance
      // so agents reading the inbox can tell at a glance that this is a
      // tap rather than the customer typing the same words.
      return (
        <div className="flex flex-col gap-0.5">
          <span className="text-muted-foreground inline-flex items-center gap-1 text-[10px] font-medium tracking-wide uppercase">
            <CornerDownLeft className="h-3 w-3" />
            Button reply
          </span>
          <p className="text-sm break-words whitespace-pre-wrap">
            {message.content_text || '[Interactive reply]'}
          </p>
        </div>
      );
    }

    default:
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.content_text || '[Unsupported message type]'}
        </p>
      );
  }
}

export function MessageBubble({
  message,
  reply,
  reactions,
  currentUserId,
  onToggleReaction,
}: MessageBubbleProps) {
  const isAgent =
    message.sender_type === 'agent' || message.sender_type === 'bot';
  const time = format(new Date(message.created_at), 'HH:mm');
  const sentFromPhone = message.provider_direction === 'phone_outbound';
  const presentation = mirrorMessagePresentation(message);
  if (presentation.kind === 'technical') {
    return (
      <div role="note" aria-label="Evento técnico do WhatsApp"
        className="mx-auto max-w-md rounded-lg border border-border bg-muted/60 px-3 py-2 text-center text-xs text-muted-foreground">
        <p className="font-medium">{presentation.title}</p>
        <p className="mt-1">{presentation.description}</p>
        <time className="mt-1 block text-[10px]" dateTime={message.created_at}>{time}</time>
      </div>
    );
  }

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div className={cn('flex min-w-0 max-w-full flex-col', isAgent ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'relative min-w-0 max-w-full rounded-2xl px-3 py-2',
          isAgent
            ? 'bg-primary text-primary-foreground rounded-br-md'
            : 'bg-muted text-foreground rounded-bl-md'
        )}
      >
        {reply && (
          <ReplyQuote
            authorLabel={reply.authorLabel}
            preview={reply.preview}
            onPrimary={isAgent}
          />
        )}
        <MessageContent message={message} />
        <div
          className={cn(
            'mt-1 flex flex-wrap items-center gap-1',
            isAgent ? 'justify-end' : 'justify-start'
          )}
        >
          {sentFromPhone && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px]',
                isAgent
                  ? 'bg-primary-foreground/15 text-primary-foreground/75'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              <Smartphone className="h-2.5 w-2.5" />
              <span title="Saída recebida pelo WhatsApp sem identificação de envio pela fila do DOMINA neste registro. Pode vir do aparelho, WhatsApp Web ou outra integração; este dado não identifica o autor.">Origem: WhatsApp</span>
            </span>
          )}
          <span
            className={cn(
              'text-[10px]',
              // Outbound bubbles sit on the primary fill, so the
              // timestamp must read against that (not the neutral
              // foreground) — otherwise it goes low-contrast in light
              // mode. Inbound bubbles use the muted surface.
              isAgent ? 'text-primary-foreground/70' : 'text-muted-foreground'
            )}
          >
            {time}
          </span>
          {isAgent && <StatusIcon status={message.status} />}
        </div>
      </div>
      {reactions && reactions.length > 0 && onToggleReaction && (
        <MessageReactions
          reactions={reactions}
          currentUserId={currentUserId}
          onToggle={onToggleReaction}
        />
      )}
    </div>
  );
}
