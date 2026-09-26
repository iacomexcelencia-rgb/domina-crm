import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, LockKeyhole } from 'lucide-react';

import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';

export default async function CommercialLayout({
  children,
}: {
  children: ReactNode;
}) {
  try {
    await requireAccountFeature('commercial_proposals', 'agent');
    return children;
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return (
        <main className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-6 py-12">
          <section className="bg-card border-border w-full max-w-xl rounded-2xl border p-8 text-center shadow-sm">
            <div className="bg-muted text-muted-foreground mx-auto flex size-12 items-center justify-center rounded-full">
              <LockKeyhole className="size-5" aria-hidden="true" />
            </div>
            <p className="text-primary mt-5 text-sm font-medium">
              Recurso do DOMINA Avançado
            </p>
            <h1 className="text-foreground mt-1 text-2xl font-semibold">
              Catálogo, propostas e pagamentos
            </h1>
            <p className="text-muted-foreground mt-3 text-sm leading-6">
              Este módulo precisa estar ativo para a empresa. A conta Base
              continua sem acesso e sem novos processos.
            </p>
            <Link
              href="/dashboard"
              className="bg-primary text-primary-foreground hover:bg-primary/90 mt-7 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium"
            >
              <ArrowLeft className="size-4" /> Voltar ao painel
            </Link>
          </section>
        </main>
      );
    }
    throw error;
  }
}
