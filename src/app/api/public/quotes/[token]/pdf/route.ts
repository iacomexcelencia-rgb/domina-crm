import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { formatMoney, formatQuantity } from '@/lib/commercial/money';
import { loadPublicCommercialQuote } from '@/lib/commercial/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clean(value: unknown) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?')
    .trim();
}

function wrap(text: string, max = 82) {
  const words = clean(text).split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > max && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const db = supabaseAdmin();
    const loaded = await loadPublicCommercialQuote(db, token);
    if (!loaded)
      return new Response('Proposta não encontrada.', { status: 404 });
    const { data: hasFeature } = await db.rpc('account_has_feature', {
      target_account_id: loaded.quote.account_id,
      target_feature_key: 'commercial_proposals',
    });
    if (hasFeature !== true) {
      return new Response('Proposta não encontrada.', { status: 404 });
    }
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const snapshot = loaded.version.snapshot;
    let page = pdf.addPage([595.28, 841.89]);
    let y = 790;
    const draw = (text: string, size = 10, isBold = false, x = 48) => {
      page.drawText(clean(text), {
        x,
        y,
        size,
        font: isBold ? bold : regular,
        color: rgb(0.1, 0.13, 0.2),
      });
      y -= size + 7;
    };
    const nextPage = () => {
      page = pdf.addPage([595.28, 841.89]);
      y = 790;
    };
    const ensure = (height = 60) => {
      if (y < height) nextPage();
    };

    draw('PROPOSTA COMERCIAL', 11, true);
    draw(snapshot.deal.title, 22, true);
    draw(`${snapshot.quoteNumber} - versao ${loaded.version.version}`, 10);
    y -= 12;
    draw(`De: ${snapshot.issuer.name}`, 11, true);
    draw(`Para: ${snapshot.recipient.name}`, 11, true);
    if (snapshot.recipient.company) draw(snapshot.recipient.company, 10);
    y -= 14;
    draw('ITENS', 11, true);
    for (const item of snapshot.items) {
      ensure(80);
      for (const line of wrap(item.description, 72)) draw(line, 10, true);
      draw(
        `${formatQuantity(item.quantityMilli)} ${item.unit} x ${formatMoney(
          item.unitPriceCents,
          snapshot.currency
        )} | desconto ${item.discountBps / 100}% | ${formatMoney(
          item.subtotalCents,
          snapshot.currency
        )}`,
        9
      );
      y -= 4;
    }
    ensure(120);
    y -= 8;
    draw(
      `Subtotal: ${formatMoney(loaded.version.subtotal_cents, snapshot.currency)}`,
      11
    );
    draw(
      `Desconto geral: ${formatMoney(loaded.version.discount_cents, snapshot.currency)}`,
      11
    );
    draw(
      `TOTAL: ${formatMoney(loaded.version.total_cents, snapshot.currency)}`,
      16,
      true
    );
    if (loaded.version.expires_on)
      draw(`Validade: ${loaded.version.expires_on}`, 10);
    if (loaded.version.notes) {
      y -= 10;
      draw('OBSERVACOES', 11, true);
      for (const line of wrap(loaded.version.notes)) {
        ensure(40);
        draw(line, 9);
      }
    }
    y -= 20;
    draw(
      'Documento gerado pelo DOMINA CRM. O aceite online registra a versao imutavel.',
      8
    );

    const bytes = await pdf.save();
    return new Response(Buffer.from(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${snapshot.quoteNumber}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch {
    return new Response('Link inválido ou expirado.', { status: 404 });
  }
}
