import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSignedToken, verifySignedToken } from '@/lib/signed-token';
import type { CommercialQuoteVersion } from './types';

export const COMMERCIAL_QUOTE_TOKEN_PURPOSE = 'commercial_quote';

export function commercialQuoteUrl(
  origin: string,
  quoteId: string,
  versionId: string
) {
  const token = createSignedToken(
    COMMERCIAL_QUOTE_TOKEN_PURPOSE,
    { quoteId, versionId },
    366 * 24 * 60 * 60
  );
  return `${origin}/quote/${token}`;
}

export function verifyCommercialQuoteToken(token: string) {
  return verifySignedToken<{ quoteId: string; versionId: string }>(
    token,
    COMMERCIAL_QUOTE_TOKEN_PURPOSE
  );
}

export async function loadPublicCommercialQuote(
  db: SupabaseClient,
  token: string
) {
  const payload = verifyCommercialQuoteToken(token);
  const [
    { data: quote, error: quoteError },
    { data: version, error: versionError },
  ] = await Promise.all([
    db
      .from('commercial_quotes')
      .select(
        'id,account_id,status,current_version,expires_on,accepted_at,cancelled_at'
      )
      .eq('id', payload.quoteId)
      .maybeSingle(),
    db
      .from('commercial_quote_versions')
      .select('*')
      .eq('id', payload.versionId)
      .eq('quote_id', payload.quoteId)
      .maybeSingle(),
  ]);
  if (quoteError) throw quoteError;
  if (versionError) throw versionError;
  if (!quote || !version) return null;
  return {
    quote,
    version: version as CommercialQuoteVersion,
    isCurrent: quote.current_version === version.version,
  };
}

export function requestIpHash(request: Request) {
  const raw =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim();
  if (!raw) return null;
  const secret =
    process.env.PUBLIC_LINK_SIGNING_KEY || process.env.ENCRYPTION_KEY;
  if (!secret) return null;
  return crypto
    .createHmac('sha256', secret)
    .update(`commercial-acceptance:${raw}`)
    .digest('hex');
}

export function commercialDatabaseError(error: unknown) {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number(error.status)
      : 0;
  if (status === 401 || status === 402 || status === 403) {
    return NextResponse.json(
      {
        error:
          error && typeof error === 'object' && 'message' in error
            ? String(error.message)
            : 'Acesso negado.',
      },
      { status }
    );
  }
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : '';
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : '';
  if (code === 'P0002') {
    return NextResponse.json(
      { error: 'Registro não encontrado.' },
      { status: 404 }
    );
  }
  if (code === '42501') {
    return NextResponse.json(
      { error: 'Este recurso não está disponível para a empresa.' },
      { status: 403 }
    );
  }
  if (code === '22023' || code === '23514') {
    return NextResponse.json(
      { error: message || 'Dados comerciais inválidos.' },
      { status: 400 }
    );
  }
  if (code === '55000' || code === '23505') {
    return NextResponse.json(
      { error: message || 'A operação conflita com o estado atual.' },
      { status: 409 }
    );
  }
  console.error('[commercial] database error:', error);
  return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
}
