import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function LegalPage({
  eyebrow,
  title,
  description,
  updatedAt,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  updatedAt: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen glass-canvas text-foreground">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-96 bg-[radial-gradient(circle_at_top,rgba(37,99,235,0.24),transparent_68%)]" />
      <div className="relative mx-auto max-w-4xl px-5 py-10 sm:px-8 sm:py-16">
        <header className="flex items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-3"
            aria-label="DOMINA CRM"
          >
            <Image
              src="/brand/domina-crm.png"
              alt="DOMINA CRM"
              width={52}
              height={52}
              className="size-11 rounded-xl object-contain"
            />
            <span className="font-heading text-lg font-bold">DOMINA CRM</span>
          </Link>
          <Link
            href="/"
            className="rounded-full border border-border px-4 py-2 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            Voltar ao site
          </Link>
        </header>

        <section className="mt-14 rounded-[2rem] border glass-panel border-border p-6 shadow-2xl backdrop-blur sm:p-10">
          <p className="text-xs font-semibold tracking-[0.2em] text-primary uppercase">
            {eyebrow}
          </p>
          <h1 className="font-heading mt-3 text-3xl font-bold tracking-tight sm:text-5xl">
            {title}
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
            {description}
          </p>
          <p className="mt-4 text-xs text-muted-foreground">
            Atualizado em {updatedAt}
          </p>

          <article className="[&_h2]:font-heading mt-10 space-y-8 text-sm leading-7 text-foreground [&_a]:font-medium [&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_p+ul]:mt-3">
            {children}
          </article>
        </section>

        <footer className="mt-8 flex flex-col gap-3 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 DOMINA CRM · Uma solução ExcelêncIA</span>
          <nav className="flex flex-wrap gap-4">
            <Link href="/privacidade">Privacidade</Link>
            <Link href="/termos">Termos</Link>
            <Link href="/exclusao-de-dados">Exclusão de dados</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
