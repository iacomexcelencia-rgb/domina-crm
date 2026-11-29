import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Message } from '@/types';
import { MessageBubble } from './message-bubble';

const document = {
  id: 'document-test', conversation_id: 'conversation-test', sender_type: 'agent',
  content_type: 'document', status: 'sent', created_at: '2026-11-11T13:53:54Z',
  media_url: 'https://storage.example/BlackSummit.mp4', media_mime_type: 'video/mp4',
  content_text: 'Bruna, a Black Summit vai até 13/11.\n\nR$ 299 no Pix.\n\nVeja o convite da Suzy.',
} satisfies Message;

describe('document message presentation', () => {
  it('shows a file link and the complete multiline caption separately', () => {
    const html = renderToStaticMarkup(<MessageBubble message={document} />);
    expect(html).toContain('Abrir arquivo: BlackSummit.mp4');
    expect(html).toContain('<span class="min-w-0 truncate">BlackSummit.mp4</span>');
    expect(html).toContain('whitespace-pre-wrap');
    expect(html).toContain(document.content_text);
    expect(html).not.toContain('truncate">Bruna,');
    expect(html).toContain('min-w-0 max-w-full');
  });

  it('uses provided filenames and does not duplicate filename-only legacy messages', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...document,
      media_filename: 'Comprovante.pdf', content_text: 'Comprovante.pdf',
    }} />);
    expect(html).toContain('Abrir arquivo: Comprovante.pdf');
    expect(html).not.toContain('whitespace-pre-wrap');
  });

  it('preserves caption text even when the attachment is unavailable', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...document, media_url: undefined }} />);
    expect(html).toContain(document.content_text);
    expect(html).toContain('Arquivo anexado unavailable');
  });

  it('does not turn an opaque media proxy identifier into a filename', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...document,
      media_url: '/api/whatsapp/media/opaque-id',
    }} />);
    expect(html).toContain('Abrir arquivo: Arquivo anexado');
    expect(html).toContain(document.content_text);
  });
});

describe('WhatsApp protocol and interactive messages', () => {
  const base = {
    id: 'event-test', conversation_id: 'conversation-test', sender_type: 'customer',
    content_type: 'text', status: 'delivered', created_at: '2026-11-18T23:11:22Z',
  } satisfies Message;

  it('renders welcome events as a neutral note without a customer bubble or delivery status', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...base,
      provider_payload: { message: { message: { protocolMessage: { type: 'REQUEST_WELCOME_MESSAGE' } } } },
    }} />);
    expect(html).toContain('role="note"');
    expect(html).toContain('Sinalização do WhatsApp');
    expect(html).toContain('não contém uma mensagem escrita pelo cliente');
    expect(html).not.toContain('rounded-bl-md');
    expect(html).not.toContain('bg-primary');
  });

  it('shows structured cards and their read-only labels without leaking provider URLs or secrets', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...base, sender_type: 'agent',
      provider_direction: 'phone_outbound',
      provider_payload: { message: { message: { buttonsMessage: {
        contentText: 'SERGIPE SUMMIT 2027', headerType: 'IMAGE',
        imageMessage: { url: 'https://provider.invalid/encrypted', mediaKey: 'do-not-render' },
        buttons: [{ buttonText: { displayText: 'Tenho interesse' } }],
      } } } },
    }} />);
    expect(html).toContain('SERGIPE SUMMIT 2027');
    expect(html).toContain('Tenho interesse');
    expect(html).toContain('Cartão com imagem e botões');
    expect(html).toContain('Origem: WhatsApp');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('provider.invalid');
    expect(html).not.toContain('do-not-render');
  });

  it('escapes external card text and supplies a visible fallback for empty unrecognized messages', () => {
    const html = renderToStaticMarkup(<MessageBubble message={{ ...base,
      provider_payload: { buttonsMessage: { contentText: '<script>bad()</script>' } },
    }} />);
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(renderToStaticMarkup(<MessageBubble message={base} />))
      .toContain('Conteúdo desta mensagem indisponível.');
  });
});
