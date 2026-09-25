'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CreditCard,
  ExternalLink,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import {
  DOMINA_CHECKOUT_PLANS,
  getDominaCheckoutPlan,
} from '@/lib/billing/checkout';
import { cn } from '@/lib/utils';

const PLAN_FEATURES = [
  'Até 3 usuários',
  'Contatos, etiquetas e importação de bases',
  'Funis e oportunidades personalizáveis',
  'WhatsApp com envio e recebimento pelo DOMINA Mirror',
  'Radar de prospecção e painel de gestão',
] as const;

export function CheckoutPanel() {
  const { account } = useAuth();
  const renewal = account?.billing_status === 'active';
  const currentConnections = account?.max_whatsapp_connections ?? 1;
  const [selectedConnections, setSelectedConnections] = useState(1);
  const selectedPlan = getDominaCheckoutPlan(selectedConnections);

  useEffect(() => {
    setSelectedConnections(
      getDominaCheckoutPlan(currentConnections).whatsappConnections
    );
  }, [currentConnections]);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
      <Card className="border-primary/30 overflow-hidden shadow-sm">
        <div className="bg-primary h-1.5" />
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-primary text-xs font-semibold tracking-[0.16em] uppercase">
                Plano único
              </p>
              <CardTitle className="mt-2 text-2xl">DOMINA CRM</CardTitle>
            </div>
            <div className="text-right">
              <p className="text-3xl font-bold tracking-tight">
                {selectedPlan.monthlyPriceLabel}
              </p>
              <p className="text-muted-foreground text-xs">por mês</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="border-border bg-muted/20 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Quantidade de WhatsApps</p>
                <p className="text-muted-foreground mt-1 text-xs">
                  1 conexão inclusa; cada WhatsApp adicional custa R$ 19,90 por
                  mês.
                </p>
              </div>
              <span className="text-muted-foreground text-xs">
                Limite atual: {currentConnections}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2">
              {DOMINA_CHECKOUT_PLANS.map((plan) => {
                const selected =
                  plan.whatsappConnections === selectedPlan.whatsappConnections;

                return (
                  <button
                    key={plan.whatsappConnections}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      setSelectedConnections(plan.whatsappConnections)
                    }
                    className={cn(
                      'rounded-lg border px-2 py-3 text-center transition-colors',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background hover:border-primary/50'
                    )}
                  >
                    <span className="block text-sm font-semibold">
                      {plan.whatsappConnections}
                    </span>
                    <span className="mt-0.5 block text-[10px] opacity-80">
                      WhatsApp{plan.whatsappConnections === 1 ? '' : 's'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="grid gap-3 text-sm sm:grid-cols-2">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                <Check className="size-3.5" />
              </span>
              <span>
                {selectedPlan.whatsappConnections} WhatsApp
                {selectedPlan.whatsappConnections === 1 ? '' : 's'} conectado
                {selectedPlan.whatsappConnections === 1 ? '' : 's'}
              </span>
            </li>
            {PLAN_FEATURES.map((feature) => (
              <li key={feature} className="flex items-start gap-2">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                  <Check className="size-3.5" />
                </span>
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          <p className="text-muted-foreground bg-muted/30 rounded-lg border px-4 py-3 text-xs leading-5">
            Campanhas, Automações, Fluxos e Agentes IA não fazem parte deste
            plano neste momento.
          </p>

          <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <CreditCard className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300" />
              <div>
                <p className="text-sm font-semibold">Renovação mensal manual</p>
                <p className="text-muted-foreground mt-1 text-xs leading-5">
                  Este link do PagBank é de pagamento avulso. Ele aceita cartão,
                  Pix e boleto, mas não faz uma nova cobrança automática no mês
                  seguinte. O DOMINA avisará dentro do app com 48 e 24 horas de
                  antecedência para você renovar pelo mesmo checkout.
                </p>
              </div>
            </div>
          </div>

          <Button
            size="lg"
            className="w-full"
            render={
              <a
                href={selectedPlan.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            {renewal ? 'Renovar' : 'Pagar'} {selectedPlan.monthlyPriceLabel}
            <ExternalLink className="size-4" />
          </Button>
          <p className="text-muted-foreground text-center text-xs">
            O PagBank abrirá em uma nova aba. O DOMINA não recebe nem armazena
            os dados do seu cartão.
          </p>
        </CardContent>
      </Card>

      <div className="space-y-5">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldCheck className="text-primary size-5" />
              Pagamento protegido
            </CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground space-y-4 text-sm">
            <div className="flex items-start gap-3">
              <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                1
              </span>
              <p>Conclua o pagamento no ambiente oficial do PagBank.</p>
            </div>
            <div className="flex items-start gap-3">
              <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                2
              </span>
              <p>Volte a esta aba e informe que finalizou o pagamento.</p>
            </div>
            <div className="flex items-start gap-3">
              <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                3
              </span>
              <p>
                A assinatura é liberada somente após a confirmação financeira.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <div className="flex items-start gap-3">
              <LockKeyhole className="text-primary mt-0.5 size-5 shrink-0" />
              <div>
                <p className="text-sm font-semibold">
                  Já concluiu o pagamento?
                </p>
                <p className="text-muted-foreground mt-1 text-xs leading-5">
                  Continue para a página de retorno. Essa ação não libera a
                  conta sem a confirmação do PagBank.
                </p>
              </div>
            </div>
            <Link
              href={`/checkout/obrigado?whatsapps=${selectedPlan.whatsappConnections}`}
              className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}
            >
              Já finalizei o pagamento
              <ArrowRight className="size-4" />
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
