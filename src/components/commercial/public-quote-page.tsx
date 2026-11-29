'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Loader2, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatMoney, formatQuantity } from '@/lib/commercial/money';
import type { CommercialQuoteVersion } from '@/lib/commercial/types';

interface QuoteResponse {
  quote: { status: string; acceptedAt: string | null; isCurrent: boolean };
  version: CommercialQuoteVersion;
}

async function loadQuote(token: string): Promise<QuoteResponse> {
  const response = await fetch(`/api/public/quotes/${token}`, {
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'Proposta indisponível.');
  return body as QuoteResponse;
}

export function PublicQuotePage({ token }: { token: string }) {
  const [data, setData] = useState<QuoteResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    let active = true;
    void loadQuote(token)
      .then((quote) => {
        if (active) setData(quote);
      })
      .catch((cause) => {
        if (active) {
          setError(
            cause instanceof Error ? cause.message : 'Proposta indisponível.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function accept() {
    setAccepting(true);
    setError('');
    const response = await fetch(`/api/public/quotes/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ signerName, signerEmail }),
    });
    const body = await response.json().catch(() => ({}));
    setAccepting(false);
    if (!response.ok) {
      setError(body.error ?? 'Não foi possível registrar o aceite.');
      return;
    }
    setData(await loadQuote(token));
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center glass-canvas p-6">
        <Loader2 className="size-8 animate-spin text-blue-600" />
      </main>
    );
  }
  if (error && !data) {
    return (
      <main className="flex min-h-screen items-center justify-center glass-canvas p-6">
        <div className="max-w-lg rounded-2xl glass-panel border p-8 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-foreground">
            Proposta indisponível
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        </div>
      </main>
    );
  }
  if (!data) return null;

  const { version, quote } = data;
  const snapshot = version.snapshot;
  const expired = Boolean(
    version.expires_on &&
    `${version.expires_on}T23:59:59` < new Date().toISOString()
  );
  const accepted = quote.status === 'accepted';
  const canAccept =
    quote.isCurrent && !accepted && !expired && quote.status !== 'cancelled';

  return (
    <main className="min-h-screen glass-canvas px-4 py-8 text-foreground sm:px-6">
      <div className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-border glass-panel">
        <header className="bg-slate-950 px-6 py-8 text-white sm:px-10">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
            <div>
              <p className="text-sm font-semibold tracking-[0.2em] text-blue-300 uppercase">
                Proposta comercial
              </p>
              <h1 className="mt-2 text-3xl font-bold">{snapshot.deal.title}</h1>
              <p className="mt-2 text-sm text-slate-300">
                {snapshot.quoteNumber} · versão {version.version}
              </p>
            </div>
            <Button
              variant="outline"
              className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              render={<a href={`/api/public/quotes/${token}/pdf`} />}
            >
              <Download className="size-4" /> Baixar PDF
            </Button>
          </div>
        </header>

        <section className="grid gap-6 border-b border-border px-6 py-7 sm:grid-cols-2 sm:px-10">
          <div>
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              De
            </p>
            <p className="mt-1 font-semibold">{snapshot.issuer.name}</p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Para
            </p>
            <p className="mt-1 font-semibold">{snapshot.recipient.name}</p>
            {snapshot.recipient.company ? (
              <p className="text-sm text-muted-foreground">
                {snapshot.recipient.company}
              </p>
            ) : null}
          </div>
        </section>

        <section className="px-6 py-7 sm:px-10">
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted text-left text-xs tracking-wider text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3 text-right">Qtd.</th>
                  <th className="px-4 py-3 text-right">Preço</th>
                  <th className="px-4 py-3 text-right">Desconto</th>
                  <th className="px-4 py-3 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {snapshot.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-4 font-medium">
                      {item.description}
                    </td>
                    <td className="px-4 py-4 text-right">
                      {formatQuantity(item.quantityMilli)} {item.unit}
                    </td>
                    <td className="px-4 py-4 text-right">
                      {formatMoney(item.unitPriceCents, snapshot.currency)}
                    </td>
                    <td className="px-4 py-4 text-right">
                      {item.discountBps / 100}%
                    </td>
                    <td className="px-4 py-4 text-right font-semibold">
                      {formatMoney(item.subtotalCents, snapshot.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-6 ml-auto max-w-sm space-y-2 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span>
                {formatMoney(version.subtotal_cents, snapshot.currency)}
              </span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Desconto geral</span>
              <span>
                - {formatMoney(version.discount_cents, snapshot.currency)}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-3 text-xl font-bold">
              <span>Total</span>
              <span>{formatMoney(version.total_cents, snapshot.currency)}</span>
            </div>
          </div>

          {version.notes ? (
            <div className="mt-7 rounded-2xl bg-muted p-5">
              <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                Observações
              </p>
              <p className="mt-2 text-sm whitespace-pre-wrap text-foreground">
                {version.notes}
              </p>
            </div>
          ) : null}

          <p className="mt-5 text-sm text-muted-foreground">
            {version.expires_on
              ? `Válida até ${new Date(`${version.expires_on}T12:00:00`).toLocaleDateString('pt-BR')}.`
              : 'Esta proposta não possui data de expiração.'}
          </p>
        </section>

        <section className="border-t border-border bg-card-2 px-6 py-7 sm:px-10">
          {accepted ? (
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900">
              <CheckCircle2 className="mt-0.5 size-6 shrink-0" />
              <div>
                <h2 className="font-semibold">Proposta aceita</h2>
                <p className="mt-1 text-sm">
                  O aceite foi registrado com data, versão e trilha de
                  auditoria.
                </p>
              </div>
            </div>
          ) : canAccept ? (
            <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="signer-name">Seu nome</Label>
                  <Input
                    id="signer-name"
                    value={signerName}
                    onChange={(event) => setSignerName(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signer-email">Seu e-mail</Label>
                  <Input
                    id="signer-email"
                    type="email"
                    value={signerEmail}
                    onChange={(event) => setSignerEmail(event.target.value)}
                  />
                </div>
              </div>
              <Button
                onClick={() => void accept()}
                disabled={
                  accepting || !signerName.trim() || !signerEmail.trim()
                }
              >
                {accepting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="size-4" />
                )}
                Aceitar proposta
              </Button>
            </div>
          ) : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
              {expired
                ? 'Esta proposta expirou.'
                : quote.isCurrent
                  ? 'Esta proposta não está disponível para aceite.'
                  : 'Este link corresponde a uma versão antiga. Solicite o link mais recente.'}
            </p>
          )}
          {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        </section>
      </div>
    </main>
  );
}
