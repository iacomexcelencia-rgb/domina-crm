import { NextResponse } from 'next/server';

import {
  commercialDatabaseError,
  loadPublicCommercialQuote,
  requestIpHash,
} from '@/lib/commercial/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PUBLIC_QUOTE_READ = { limit: 90, windowMs: 60_000 } as const;
const PUBLIC_QUOTE_ACCEPT = { limit: 10, windowMs: 60_000 } as const;

function requestKey(request: Request, token: string) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  return `${ip}:${token.slice(-16)}`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const limit = checkRateLimit(
      `commercial-quote-read:${requestKey(request, token)}`,
      PUBLIC_QUOTE_READ
    );
    if (!limit.success) return rateLimitResponse(limit);
    const db = supabaseAdmin();
    const loaded = await loadPublicCommercialQuote(db, token);
    if (!loaded)
      return NextResponse.json(
        { error: 'Proposta não encontrada.' },
        { status: 404 }
      );
    const { data: hasFeature } = await db.rpc('account_has_feature', {
      target_account_id: loaded.quote.account_id,
      target_feature_key: 'commercial_proposals',
    });
    if (hasFeature !== true) {
      return NextResponse.json(
        { error: 'Proposta indisponível.' },
        { status: 404 }
      );
    }
    await db.rpc('record_commercial_quote_view', {
      target_quote_id: loaded.quote.id,
      target_quote_version_id: loaded.version.id,
    });
    return NextResponse.json({
      quote: {
        status: loaded.quote.status,
        acceptedAt: loaded.quote.accepted_at,
        isCurrent: loaded.isCurrent,
      },
      version: loaded.version,
    });
  } catch (error) {
    if (error instanceof Error && /signed token/i.test(error.message)) {
      return NextResponse.json(
        { error: 'Link inválido ou expirado.' },
        { status: 404 }
      );
    }
    return commercialDatabaseError(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const limit = checkRateLimit(
      `commercial-quote-accept:${requestKey(request, token)}`,
      PUBLIC_QUOTE_ACCEPT
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const signerName =
      typeof body?.signerName === 'string' ? body.signerName.trim() : '';
    const signerEmail =
      typeof body?.signerEmail === 'string'
        ? body.signerEmail.trim().toLowerCase()
        : '';
    if (
      !signerName ||
      signerName.length > 160 ||
      !/^\S+@\S+\.\S+$/.test(signerEmail)
    ) {
      return NextResponse.json(
        { error: 'Informe nome e e-mail válidos para o aceite.' },
        { status: 400 }
      );
    }
    const db = supabaseAdmin();
    const loaded = await loadPublicCommercialQuote(db, token);
    if (!loaded)
      return NextResponse.json(
        { error: 'Proposta não encontrada.' },
        { status: 404 }
      );
    if (!loaded.isCurrent) {
      return NextResponse.json(
        { error: 'Existe uma versão mais recente desta proposta.' },
        { status: 409 }
      );
    }
    const { data: acceptance, error } = await db
      .rpc('accept_commercial_quote', {
        target_quote_id: loaded.quote.id,
        target_quote_version_id: loaded.version.id,
        target_signer_name: signerName,
        target_signer_email: signerEmail,
        target_ip_hash: requestIpHash(request),
        target_user_agent: request.headers.get('user-agent'),
      })
      .single();
    if (error) throw error;
    return NextResponse.json({ acceptance });
  } catch (error) {
    if (error instanceof Error && /signed token/i.test(error.message)) {
      return NextResponse.json(
        { error: 'Link inválido ou expirado.' },
        { status: 404 }
      );
    }
    return commercialDatabaseError(error);
  }
}
