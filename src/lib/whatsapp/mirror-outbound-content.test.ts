import { describe, expect, it } from 'vitest';

import { buildBaileysOutboundContent } from './mirror-outbound-content';

describe('buildBaileysOutboundContent', () => {
  it('builds an image with caption', () => {
    expect(
      buildBaileysOutboundContent({
        content_type: 'image',
        content_text: 'Carteirinha',
        media_url: 'https://cdn.example/carteirinha.jpg',
        media_mime_type: 'image/jpeg',
        media_filename: 'carteirinha.jpg',
      })
    ).toEqual({
      image: { url: 'https://cdn.example/carteirinha.jpg' },
      caption: 'Carteirinha',
    });
  });

  it('preserves document metadata', () => {
    expect(
      buildBaileysOutboundContent({
        content_type: 'document',
        content_text: null,
        media_url: 'https://cdn.example/recibo.pdf',
        media_mime_type: 'application/pdf',
        media_filename: 'recibo.pdf',
      })
    ).toMatchObject({
      document: { url: 'https://cdn.example/recibo.pdf' },
      mimetype: 'application/pdf',
      fileName: 'recibo.pdf',
    });
  });

  it('rejects non-HTTPS media URLs', () => {
    expect(() =>
      buildBaileysOutboundContent({
        content_type: 'image',
        content_text: null,
        media_url: 'file:///tmp/photo.jpg',
        media_mime_type: 'image/jpeg',
        media_filename: 'photo.jpg',
      })
    ).toThrow('Arquivo de midia invalido');
  });
});
