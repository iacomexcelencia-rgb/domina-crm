import { NextResponse } from 'next/server';

import { parseMoneyToCents } from '@/lib/commercial/money';
import {
  commercialDatabaseError,
  commercialQuoteUrl,
} from '@/lib/commercial/server';
import { requireAccountFeature } from '@/lib/product-access/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'agent'
    );
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const expiresOn =
      typeof body?.expiresOn === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.expiresOn)
        ? body.expiresOn
        : null;
    const notes =
      typeof body?.notes === 'string' ? body.notes.trim().slice(0, 5000) : '';
    const discountCents = parseMoneyToCents(body?.discountAmount ?? '0');
    if (discountCents === null) {
      return NextResponse.json(
        { error: 'Desconto inválido.' },
        { status: 400 }
      );
    }
    const { data: quote } = await context.supabase
      .from('commercial_quotes')
      .select('id')
      .eq('id', id)
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (!quote)
      return NextResponse.json(
        { error: 'Proposta não encontrada.' },
        { status: 404 }
      );
    const { data: version, error } = await context.supabase
      .rpc('publish_commercial_quote_version', {
        target_quote_id: id,
        target_expires_on: expiresOn,
        target_notes: notes || null,
        target_discount_cents: discountCents,
      })
      .single();
    if (error) throw error;
    const typedVersion = version as { id: string };
    return NextResponse.json({
      version,
      publicUrl: commercialQuoteUrl(
        new URL(request.url).origin,
        id,
        typedVersion.id
      ),
    });
  } catch (error) {
    return commercialDatabaseError(error);
  }
}
