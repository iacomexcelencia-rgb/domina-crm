'use client';

import Link from 'next/link';
import {
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Crown,
  Mail,
  ShieldAlert,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import {
  daysUntil,
  getBillingLabel,
  isAccountEntitled,
} from '@/lib/billing/status';
import { getDominaCheckoutPlan } from '@/lib/billing/checkout';
import { cn } from '@/lib/utils';

function formatDate(value: string | null) {
  if (!value) return 'Sem data definida';

  // Billing dates are chosen as calendar days in the Admin screen. Parsing a
  // stored midnight UTC timestamp in Brazil shifts it to the previous day
  // (15/10 became 14/10), so preserve the selected calendar date here.
  const calendarDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (calendarDate) {
    const [, year, month, day] = calendarDate;
    return `${day}/${month}/${year}`;
  }

  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

export function BillingStatusPanel() {
  const { account, canEditSettings } = useAuth();

  if (!account) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-8 text-sm">
          Carregando dados da conta...
        </CardContent>
      </Card>
    );
  }

  const entitled = isAccountEntitled(account);
  const trialDays = daysUntil(account.trial_ends_at);
  const subscriptionDays = daysUntil(account.subscription_ends_at);
  const isLifetime = account.billing_status === 'lifetime';
  const renewalDate =
    account.billing_status === 'trialing'
      ? account.trial_ends_at
      : account.subscription_ends_at;
  const automaticRenewal =
    account.billing_provider === 'asaas' &&
    Boolean(account.billing_provider_subscription_id);
  const checkoutPlan = getDominaCheckoutPlan(
    account.max_whatsapp_connections ?? 1
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">Assinatura</CardTitle>
              <p className="text-muted-foreground mt-1 text-sm">
                O plano vale para toda a empresa e todos os membros convidados.
              </p>
            </div>
            <Badge
              className={
                entitled
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-destructive/40 bg-destructive/10 text-destructive'
              }
              variant="outline"
            >
              {getBillingLabel(account.billing_status)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <div className="border-border rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              {isLifetime ? (
                <Crown className="size-4 text-amber-500" />
              ) : (
                <CalendarClock className="text-primary size-4" />
              )}
              Status atual
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLifetime ? 'Vitalicio' : entitled ? 'Liberado' : 'Bloqueado'}
            </p>
          </div>
          <div className="border-border rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CheckCircle2 className="text-primary size-4" />
              Periodo
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {account.billing_period === 'annual'
                ? 'Anual'
                : account.billing_period === 'monthly'
                  ? 'Mensal'
                  : account.billing_status === 'trialing'
                    ? 'Acesso temporário'
                    : 'Manual'}
            </p>
          </div>
          <div className="border-border rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CalendarClock className="text-primary size-4" />
              Próxima data
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLifetime ? 'Sem vencimento' : formatDate(renewalDate)}
            </p>
            {!isLifetime && account.billing_status === 'trialing' ? (
              <p className="text-muted-foreground mt-1 text-xs">
                {trialDays} dia{trialDays === 1 ? '' : 's'} restante
                {trialDays === 1 ? '' : 's'}
              </p>
            ) : null}
            {!isLifetime &&
            account.billing_status === 'active' &&
            subscriptionDays != null ? (
              <p className="text-muted-foreground mt-1 text-xs">
                {subscriptionDays} dia{subscriptionDays === 1 ? '' : 's'} ate o
                vencimento
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Pagamento e renovação</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {entitled ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">
              <div className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-4" />
                Conta liberada
              </div>
              <p className="text-muted-foreground mt-2">
                {isLifetime
                  ? 'Esta conta tem acesso vitalício e não precisa de renovação.'
                  : automaticRenewal
                    ? 'A renovação desta assinatura acontece automaticamente pelo provedor configurado.'
                    : `A renovação é mensal e manual. O DOMINA avisará com 48 e 24 horas de antecedência; use o checkout de ${checkoutPlan.monthlyPriceLabel} para renovar ${checkoutPlan.whatsappConnections} WhatsApp${checkoutPlan.whatsappConnections === 1 ? '' : 's'}.`}
              </p>
            </div>
          ) : (
            <div className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border p-4 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <ShieldAlert className="size-4" />
                Acesso pausado
              </div>
              <p className="mt-2">
                A assinatura desta empresa não está ativa. Conclua o checkout
                mensal para continuar usando contatos, conversas, funis e
                automações.
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {!automaticRenewal && !isLifetime ? (
              <Link href="/checkout" className={buttonVariants()}>
                <CreditCard className="size-4" />
                {entitled ? 'Renovar assinatura' : 'Ir para o checkout'}
              </Link>
            ) : null}
            <a
              href="mailto:omaestrodaia@gmail.com?subject=Suporte%20de%20assinatura%20DOMINA%20CRM"
              className={cn(buttonVariants({ variant: 'outline' }))}
            >
              <Mail className="size-4" />
              Falar com o suporte
            </a>
            {canEditSettings ? (
              <a
                href="/settings?tab=members"
                className={cn(buttonVariants({ variant: 'outline' }))}
              >
                Gerenciar equipe
              </a>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
