import { describe, expect, it } from 'vitest';
import manifest from './manifest';

describe('DOMINA CRM web app manifest', () => {
  it('exposes the installable DOMINA CRM experience', () => {
    expect(manifest()).toEqual({
      name: 'DOMINA CRM',
      short_name: 'DOMINA',
      description:
        'CRM comercial para equipes que vendem, acompanham oportunidades e atendem pelo WhatsApp.',
      start_url: '/dashboard',
      scope: '/',
      display: 'standalone',
      background_color: '#F6F8FC',
      theme_color: '#071126',
      orientation: 'any',
      lang: 'pt-BR',
      categories: ['business', 'productivity'],
      icons: [
        {
        src: '/pwa/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
        },
        {
        src: '/pwa/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
        },
        {
          src: '/pwa/icon-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });
});
