import { NextResponse } from 'next/server';

import { decrypt } from '@/lib/whatsapp/encryption';
import {
  CommercialAsaasError,
  createCommercialAsaasPayment,
  findCommercialAsaasPayment,
  findOrCreateCommercialAsaasCustomer,
  mapAsaasPaymentStatus,
  type AsaasEnvironment,
  type CommercialBillingType,
} from '@/lib/commercial/asaas-account';
import { commercialDatabaseError } from '@/lib/commercial/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validBillingType(value: unknown): value is CommercialBillingType {
  return (
    value === 'UNDEFINED' ||
    value === 'PIX' ||
    value === 'BOLETO' ||
    value === 'CREDIT_CARD'
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'admin'
    );
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const cpfCnpj =
      typeof body?.cpfCnpj === 'string' ? body.cpfCnpj.replace(/\D/g, '') : '';
    const dueDate = typeof body?.dueDate === 'string' ? body.dueDate : '';
    const billingType = body?.billingType;
    const installmentCount = Number(body?.installmentCount ?? 1);
    if (
      ![11, 14].includes(cpfCnpj.length) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      !validBillingType(billingType) ||
      !Number.isInteger(installmentCount) ||
      installmentCount < 1 ||
      installmentCount > 21
    ) {
      return NextResponse.json(
        { error: 'Dados da cobrança inválidos.' },
        { status: 400 }
      );
    }
    const admin = supabaseAdmin();
    const { data: quote, error: quoteError } = await admin
      .from('commercial_quotes')
      .select('*,contact:contacts(id,name,email,phone)')
      .eq('id', id)
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (quoteError) throw quoteError;
    if (!quote)
      return NextResponse.json(
        { error: 'Proposta não encontrada.' },
        { status: 404 }
      );
    if (quote.status !== 'accepted') {
      return NextResponse.json(
        { error: 'A cobrança só pode ser gerada após o aceite.' },
        { status: 409 }
      );
    }
    const { data: version, error: versionError } = await admin
      .from('commercial_quote_versions')
      .select('*')
      .eq('quote_id', quote.id)
      .eq('version', quote.current_version)
      .single();
    if (versionError) throw versionError;
    const { data: connection, error: connectionError } = await admin
      .from('asaas_connections')
      .select('*')
      .eq('account_id', context.accountId)
      .eq('status', 'active')
      .maybeSingle();
    if (connectionError) throw connectionError;
    if (!connection) {
      return NextResponse.json(
        { error: 'Conecte a conta Asaas da empresa antes de cobrar.' },
        { status: 409 }
      );
    }
    const idempotencyKey = `quote-version:${version.id}`;
    const externalReference = `domina-quote-${version.id}`;
    const { data: existing } = await admin
      .from('commercial_payments')
      .select('*')
      .eq('account_id', context.accountId)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (existing?.provider_payment_id) {
      return NextResponse.json({ payment: existing, reused: true });
    }
    let paymentRow = existing;
    if (!paymentRow) {
      const { data: inserted, error: insertError } = await admin
        .from('commercial_payments')
        .insert({
          account_id: context.accountId,
          quote_id: quote.id,
          quote_version_id: version.id,
          connection_id: connection.id,
          created_by: context.userId,
          idempotency_key: idempotencyKey,
          billing_type: billingType,
          installment_count: installmentCount,
          amount_cents: version.total_cents,
          due_date: dueDate,
        })
        .select('*')
        .single();
      if (insertError) throw insertError;
      paymentRow = inserted;
    }
    const reservedBillingType =
      paymentRow.billing_type as CommercialBillingType;
    const reservedInstallmentCount = Number(paymentRow.installment_count);
    const reservedDueDate = String(paymentRow.due_date);
    const reservedAmountCents = Number(paymentRow.amount_cents);
    const apiKey = decrypt(connection.api_key_encrypted);
    const environment = connection.environment as AsaasEnvironment;
    const contact = Array.isArray(quote.contact)
      ? quote.contact[0]
      : quote.contact;
    if (!contact) {
      return NextResponse.json(
        { error: 'A proposta não possui contato para cobrança.' },
        { status: 409 }
      );
    }
    const customer = await findOrCreateCommercialAsaasCustomer({
      apiKey,
      environment,
      externalReference: `domina-contact-${contact.id}`,
      name: contact.name || contact.phone,
      cpfCnpj,
      email: contact.email,
      mobilePhone: contact.phone,
    });
    let providerPayment = await findCommercialAsaasPayment({
      apiKey,
      environment,
      externalReference,
    });
    if (!providerPayment) {
      providerPayment = await createCommercialAsaasPayment({
        apiKey,
        environment,
        customerId: customer.id,
        billingType: reservedBillingType,
        totalCents: reservedAmountCents,
        dueDate: reservedDueDate,
        installmentCount: reservedInstallmentCount,
        externalReference,
        description: `Proposta ${version.snapshot.quoteNumber} - ${version.snapshot.deal.title}`,
      });
    }
    const status = mapAsaasPaymentStatus(
      'PAYMENT_CREATED',
      providerPayment.status
    );
    const { data: updated, error: updateError } = await admin
      .from('commercial_payments')
      .update({
        provider_customer_id: customer.id,
        provider_payment_id: providerPayment.id,
        provider_installment_id: providerPayment.installment || null,
        status,
        invoice_url: providerPayment.invoiceUrl || null,
        bank_slip_url: providerPayment.bankSlipUrl || null,
        provider_payload: providerPayment,
      })
      .eq('id', paymentRow.id)
      .select('*')
      .single();
    if (updateError) throw updateError;
    await admin.from('commercial_quote_events').insert({
      account_id: context.accountId,
      quote_id: quote.id,
      quote_version_id: version.id,
      actor_user_id: context.userId,
      event_type: 'payment_created',
      details: {
        paymentId: updated.id,
        providerPaymentId: providerPayment.id,
        installmentCount: reservedInstallmentCount,
      },
    });
    return NextResponse.json({ payment: updated }, { status: 201 });
  } catch (error) {
    if (error instanceof CommercialAsaasError) {
      return NextResponse.json(
        { error: `O Asaas recusou a cobrança: ${error.message}` },
        { status: 502 }
      );
    }
    return commercialDatabaseError(error);
  }
}
