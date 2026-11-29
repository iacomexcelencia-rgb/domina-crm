'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertTriangle, CalendarClock } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import {
  getDominaCheckoutPlan,
  getRenewalWindow,
} from '@/lib/billing/checkout';
import { cn } from '@/lib/utils';

export function BillingRenewalNotice() {
  const pathname = usePathname();
  const { account } = useAuth();

  if (!account?.self_service_billing || account.billing_status !== 'active') return null;

  const window = getRenewalWindow(account.subscription_ends_at);
  if (!window) return null;

  const automaticRenewal =
    account.billing_provider === 'asaas' &&
    Boolean(account.billing_provider_subscription_id);
  const urgent = window === '24h';
  const checkoutPlan = getDominaCheckoutPlan(
    account.max_whatsapp_connections ?? 1
  );

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-b px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6',
        urgent
          ? 'border-amber-400/50 bg-amber-500/15 text-amber-950 dark:text-amber-100'
          : 'border-primary/30 bg-primary/10 text-foreground'
      )}
      role="status"
    >
      <div className="flex items-start gap-2">
        {urgent ? (
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        ) : (
          <CalendarClock className="mt-0.5 size-4 shrink-0" />
        )}
        <div>
          <p className="font-semibold">
            Sua assinatura vence em até {window === '24h' ? '24' : '48'} horas.
          </p>
          <p className="mt-0.5 text-xs opacity-80">
            {automaticRenewal
              ? 'A renovação é automática. Confira se o cartão cadastrado está disponível para a cobrança.'
              : 'A renovação é manual. Faça o pagamento agora para evitar a pausa do acesso.'}
          </p>
        </div>
      </div>
      {!automaticRenewal && !pathname.startsWith('/checkout') ? (
        <Link
          href="/checkout"
          className={cn(buttonVariants({ size: 'sm' }), 'shrink-0')}
        >
          Renovar por {checkoutPlan.monthlyPriceLabel}
        </Link>
      ) : null}
    </div>
  );
}
