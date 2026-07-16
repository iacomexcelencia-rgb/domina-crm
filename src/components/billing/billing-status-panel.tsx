"use client";

import { CalendarClock, CheckCircle2, Crown, Mail, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import {
  daysUntil,
  getBillingLabel,
  isAccountEntitled,
} from "@/lib/billing/status";
import { cn } from "@/lib/utils";

function formatDate(value: string | null) {
  if (!value) return "Sem data definida";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

export function BillingStatusPanel() {
  const { account, canEditSettings } = useAuth();

  if (!account) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground">
          Carregando dados da conta...
        </CardContent>
      </Card>
    );
  }

  const entitled = isAccountEntitled(account);
  const trialDays = daysUntil(account.trial_ends_at);
  const subscriptionDays = daysUntil(account.subscription_ends_at);
  const isLifetime = account.billing_status === "lifetime";
  const renewalDate =
    account.billing_status === "trialing"
      ? account.trial_ends_at
      : account.subscription_ends_at;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">Assinatura</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                O plano vale para toda a empresa e todos os membros convidados.
              </p>
            </div>
            <Badge
              className={
                entitled
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }
              variant="outline"
            >
              {getBillingLabel(account.billing_status)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              {isLifetime ? (
                <Crown className="size-4 text-amber-500" />
              ) : (
                <CalendarClock className="size-4 text-primary" />
              )}
              Status atual
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLifetime
                ? "Vitalicio"
                : entitled
                  ? "Liberado"
                  : "Bloqueado"}
            </p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CheckCircle2 className="size-4 text-primary" />
              Periodo
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {account.billing_period === "annual"
                ? "Anual"
                : account.billing_period === "monthly"
                  ? "Mensal"
                  : account.billing_status === "trialing"
                    ? "30 dias gratis"
                    : "Manual"}
            </p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CalendarClock className="size-4 text-primary" />
              Proxima data
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLifetime ? "Sem vencimento" : formatDate(renewalDate)}
            </p>
            {!isLifetime && account.billing_status === "trialing" ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {trialDays} dia{trialDays === 1 ? "" : "s"} restante
                {trialDays === 1 ? "" : "s"}
              </p>
            ) : null}
            {!isLifetime && account.billing_status === "active" && subscriptionDays != null ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {subscriptionDays} dia{subscriptionDays === 1 ? "" : "s"} ate o vencimento
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Ativacao manual</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {entitled ? (
            <p className="text-sm text-muted-foreground">
              Sua conta esta liberada. Quando chegar a hora de ativar ou renovar,
              a equipe DOMINA CRM pode ajustar o plano mensal ou anual pelo painel
              administrativo.
            </p>
          ) : (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              <div className="flex items-center gap-2 font-medium">
                <ShieldAlert className="size-4" />
                Acesso pausado
              </div>
              <p className="mt-2">
                O trial desta empresa terminou. Para continuar usando contatos,
                conversas, funis e automacoes, solicite a ativacao mensal ou anual.
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <a
              href="mailto:omaestrodaia@gmail.com?subject=Ativacao%20DOMINA%20CRM"
              className={buttonVariants()}
            >
              <Mail className="size-4" />
              Solicitar ativacao
            </a>
            {canEditSettings ? (
              <a
                href="/settings?tab=members"
                className={cn(buttonVariants({ variant: "outline" }))}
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
