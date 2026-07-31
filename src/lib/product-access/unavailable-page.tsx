import Link from "next/link";
import { ArrowLeft, LockKeyhole } from "lucide-react";

import {
  LEGACY_PRODUCT_MODULES,
  type LegacyProductModule,
} from "@/lib/product-access/modules";

interface LegacyProductUnavailablePageProps {
  module: LegacyProductModule;
}

export function LegacyProductUnavailablePage({
  module,
}: LegacyProductUnavailablePageProps) {
  const product = LEGACY_PRODUCT_MODULES[module];

  return (
    <main className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-6 py-12">
      <section className="w-full max-w-xl rounded-lg border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <LockKeyhole className="h-5 w-5" aria-hidden="true" />
        </div>
        <p className="mt-5 text-sm font-medium text-primary">
          Módulo indisponível
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">
          {product.label}
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          {product.description}
        </p>
        <Link
          href="/dashboard"
          className="mt-7 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Voltar ao painel
        </Link>
      </section>
    </main>
  );
}
