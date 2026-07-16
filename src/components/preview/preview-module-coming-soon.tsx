"use client";

import Link from "next/link";
import { ArrowLeft, LockKeyhole, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PREVIEW_MODULES, type PreviewModuleKey } from "@/lib/preview-modules";

interface PreviewModuleComingSoonProps {
  moduleKey: PreviewModuleKey;
}

export function PreviewModuleComingSoon({
  moduleKey,
}: PreviewModuleComingSoonProps) {
  const moduleInfo = PREVIEW_MODULES[moduleKey];
  const Icon = moduleInfo.icon;

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <section className="w-full max-w-2xl rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Icon className="h-7 w-7" />
        </div>
        <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-300">
          <Sparkles className="h-3.5 w-3.5" />
          Em breve
        </div>
        <h1 className="mt-4 text-2xl font-bold text-foreground">
          {moduleInfo.label}
        </h1>
        <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-muted-foreground">
          {moduleInfo.description} Nesta fase de lançamento, esse módulo fica
          disponível apenas para o admin global da plataforma.
        </p>
        <div className="mt-6 rounded-xl border border-border bg-muted/40 p-4 text-left">
          <div className="flex items-start gap-3">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p className="text-sm text-muted-foreground">
              A Fábrica de Mentores já pode usar Painel, Conversas, Contatos,
              Radar, Funis, Assinatura e Configurações normalmente. Recursos
              de disparo, automação e IA entram depois com acompanhamento.
            </p>
          </div>
        </div>
        <Button
          render={
            <Link href="/dashboard" className="mt-6">
              <ArrowLeft className="h-4 w-4" />
              Voltar ao painel
            </Link>
          }
        />
      </section>
    </div>
  );
}
