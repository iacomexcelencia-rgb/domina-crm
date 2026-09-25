'use client';

import { BillingStatusPanel } from '@/components/billing/billing-status-panel';
import { CheckoutPanel } from '@/components/billing/checkout-panel';

export default function BillingPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <div>
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          Plano e assinatura
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Acompanhe a assinatura, o vencimento e a liberação da sua empresa.
        </p>
      </div>
      <div className="mt-6">
        <BillingStatusPanel />
      </div>
      <div className="mt-6">
        <CheckoutPanel />
      </div>
    </div>
  );
}
