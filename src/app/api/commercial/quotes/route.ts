import { NextResponse } from 'next/server';

import { parseMoneyToCents } from '@/lib/commercial/money';
import {
  commercialDatabaseError,
  commercialQuoteUrl,
} from '@/lib/commercial/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { data: quotes, error } = await context.supabase
      .from('commercial_quotes')
      .select(
        '*,deal:deals(id,title),contact:contacts(id,name,email,company,phone)'
      )
      .eq('account_id', context.accountId)
      .order('created_at', { ascending: false })
      .limit(250);
    if (error) throw error;
    const quoteIds = (quotes ?? []).map((quote) => quote.id);
    const { data: versions, error: versionError } = quoteIds.length
      ? await context.supabase
          .from('commercial_quote_versions')
          .select('*')
          .in('quote_id', quoteIds)
          .order('version', { ascending: false })
      : { data: [], error: null };
    if (versionError) throw versionError;
    const origin = new URL(request.url).origin;
    return NextResponse.json({
      quotes: (quotes ?? []).map((quote) => {
        const quoteVersions = (versions ?? []).filter(
          (version) => version.quote_id === quote.id
        );
        const latest = quoteVersions.find(
          (version) => version.version === quote.current_version
        );
        return {
          ...quote,
          versions: quoteVersions,
          publicUrl: latest
            ? commercialQuoteUrl(origin, quote.id, latest.id)
            : null,
        };
      }),
    });
  } catch (error) {
    return commercialDatabaseError(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const limit = checkRateLimit(
      `commercial-quote-create:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
    const expiresOn =
      typeof body?.expiresOn === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.expiresOn)
        ? body.expiresOn
        : null;
    const notes =
      typeof body?.notes === 'string' ? body.notes.trim().slice(0, 5000) : '';
    const discountCents = parseMoneyToCents(body?.discountAmount ?? '0');
    if (!dealId || discountCents === null) {
      return NextResponse.json(
        { error: 'Dados da proposta inválidos.' },
        { status: 400 }
      );
    }
    const { data: version, error } = await context.supabase
      .rpc('create_commercial_quote', {
        target_deal_id: dealId,
        target_expires_on: expiresOn,
        target_notes: notes || null,
        target_discount_cents: discountCents,
      })
      .single();
    if (error) throw error;
    const typedVersion = version as { id: string; quote_id: string };
    const publicUrl = commercialQuoteUrl(
      new URL(request.url).origin,
      typedVersion.quote_id,
      typedVersion.id
    );
    return NextResponse.json({ version, publicUrl }, { status: 201 });
  } catch (error) {
    return commercialDatabaseError(error);
  }
}
