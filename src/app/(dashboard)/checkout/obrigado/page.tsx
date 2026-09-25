import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock3,
  LayoutDashboard,
  ReceiptText,
} from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export const metadata: Metadata = {
  title: 'Pagamento recebido',
  description: 'Retorno do pagamento da assinatura DOMINA CRM.',
};

export default function CheckoutThankYouPage() {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-3xl items-center justify-center py-6">
      <Card className="w-full overflow-hidden">
        <div className="bg-primary h-1.5" />
        <CardContent className="p-6 sm:p-10">
          <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
            <CheckCircle2 className="size-8" />
          </div>
          <div className="mx-auto mt-5 max-w-xl text-center">
            <p className="text-primary text-xs font-semibold tracking-[0.18em] uppercase">
              Obrigado
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Pagamento enviado para confirmação
            </h1>
            <p className="text-muted-foreground mt-3 text-sm leading-6">
              A página de retorno confirma apenas que você concluiu a etapa no
              PagBank. A assinatura será liberada após a confirmação financeira,
              protegendo sua conta contra ativações indevidas.
            </p>
          </div>

          <div className="mx-auto mt-8 grid max-w-xl gap-3 sm:grid-cols-2">
            <div className="border-border rounded-xl border p-4">
              <ReceiptText className="text-primary size-5" />
              <p className="mt-3 text-sm font-semibold">Pagamento conferido</p>
              <p className="text-muted-foreground mt-1 text-xs leading-5">
                O PagBank processa o pagamento e a equipe confirma a assinatura.
              </p>
            </div>
            <div className="border-border rounded-xl border p-4">
              <Clock3 className="text-primary size-5" />
              <p className="mt-3 text-sm font-semibold">Status atualizado</p>
              <p className="text-muted-foreground mt-1 text-xs leading-5">
                Quando a confirmação chegar, o acesso ao CRM ficará disponível.
              </p>
            </div>
          </div>

          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link href="/billing" className={buttonVariants()}>
              Ver status da assinatura
            </Link>
            <Link
              href="/dashboard"
              className={cn(buttonVariants({ variant: 'outline' }))}
            >
              <LayoutDashboard className="size-4" />
              Voltar para o app
            </Link>
          </div>
          <p className="text-muted-foreground mt-5 text-center text-xs">
            Se a assinatura ainda estiver pendente, o DOMINA manterá você na
            página de assinatura até a confirmação.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
