import type { Metadata } from 'next';

import { CheckoutPanel } from '@/components/billing/checkout-panel';

export const metadata: Metadata = {
  title: 'Checkout',
  description: 'Pagamento da assinatura mensal do DOMINA CRM.',
};

export default function CheckoutPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <div>
        <p className="text-primary text-xs font-semibold tracking-[0.18em] uppercase">
          Assinatura DOMINA CRM
        </p>
        <h1 className="text-foreground mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Checkout seguro
        </h1>
        <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
          Revise o plano e conclua o pagamento no ambiente protegido do PagBank.
        </p>
      </div>
      <div className="mt-6">
        <CheckoutPanel />
      </div>
    </div>
  );
}
