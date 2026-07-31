"use client";

import { BillingStatusPanel } from "@/components/billing/billing-status-panel";
import { CheckoutPanel } from "@/components/billing/checkout-panel";

export default function BillingPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Plano e assinatura
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Acompanhe o trial e a liberacao comercial da sua empresa.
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
