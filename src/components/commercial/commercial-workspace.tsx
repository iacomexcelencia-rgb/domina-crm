'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileClock,
  FileText,
  Loader2,
  Package,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatMoney, formatQuantity } from '@/lib/commercial/money';
import type {
  CommercialCatalogItem,
  DealLineItem,
} from '@/lib/commercial/types';
import { cn } from '@/lib/utils';

type WorkspaceTab = 'catalog' | 'deal' | 'quotes' | 'asaas';

interface DealOption {
  id: string;
  title: string;
  status: string;
  currency: string;
  contact_id: string | null;
  contact:
    | {
        id: string;
        name: string | null;
        email: string | null;
        company: string | null;
        phone: string;
      }
    | Array<{
        id: string;
        name: string | null;
        email: string | null;
        company: string | null;
        phone: string;
      }>
    | null;
}

interface QuoteRow {
  id: string;
  deal_id: string;
  quote_number: number;
  current_version: number;
  status: string;
  currency: string;
  total_cents: number;
  discount_cents: number;
  expires_on: string | null;
  notes: string | null;
  accepted_at: string | null;
  created_at: string;
  publicUrl: string | null;
  versions: Array<{ id: string; version: number; created_at: string }>;
  deal:
    { id: string; title: string } | Array<{ id: string; title: string }> | null;
  contact:
    | { id: string; name: string | null; email: string | null }
    | Array<{ id: string; name: string | null; email: string | null }>
    | null;
}

const tabs: Array<{ key: WorkspaceTab; label: string; icon: typeof Package }> =
  [
    { key: 'catalog', label: 'Catálogo', icon: Package },
    { key: 'deal', label: 'Itens do negócio', icon: FileClock },
    { key: 'quotes', label: 'Propostas', icon: FileText },
    { key: 'asaas', label: 'Asaas da empresa', icon: CreditCard },
  ];

function isoAfterDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function statusLabel(status: string) {
  return (
    {
      draft: 'Rascunho',
      sent: 'Enviada',
      viewed: 'Visualizada',
      accepted: 'Aceita',
      expired: 'Expirada',
      cancelled: 'Cancelada',
    }[status] ?? status
  );
}

async function jsonRequest(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(body.error ?? 'Não foi possível concluir a operação.');
  return body;
}

export function CommercialWorkspace() {
  const [tab, setTab] = useState<WorkspaceTab>('catalog');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [catalog, setCatalog] = useState<CommercialCatalogItem[]>([]);
  const [deals, setDeals] = useState<DealOption[]>([]);
  const [quotes, setQuotes] = useState<QuoteRow[]>([]);
  const [connection, setConnection] = useState<Record<string, unknown> | null>(
    null
  );
  const [selectedDealId, setSelectedDealId] = useState('');
  const [dealItems, setDealItems] = useState<DealLineItem[]>([]);

  const [catalogName, setCatalogName] = useState('');
  const [catalogDescription, setCatalogDescription] = useState('');
  const [catalogType, setCatalogType] = useState<'product' | 'service'>(
    'service'
  );
  const [catalogUnit, setCatalogUnit] = useState('unidade');
  const [catalogPrice, setCatalogPrice] = useState('');

  const [lineCatalogId, setLineCatalogId] = useState('');
  const [lineQuantity, setLineQuantity] = useState('1');
  const [lineDiscount, setLineDiscount] = useState('0');

  const [quoteExpiresOn, setQuoteExpiresOn] = useState(isoAfterDays(7));
  const [quoteDiscount, setQuoteDiscount] = useState('0');
  const [quoteNotes, setQuoteNotes] = useState('');

  const [asaasKey, setAsaasKey] = useState('');
  const [asaasEnvironment, setAsaasEnvironment] = useState<
    'sandbox' | 'production'
  >('sandbox');
  const [asaasEmail, setAsaasEmail] = useState('');

  const [paymentQuoteId, setPaymentQuoteId] = useState('');
  const [payerDocument, setPayerDocument] = useState('');
  const [paymentDueDate, setPaymentDueDate] = useState(isoAfterDays(3));
  const [paymentBillingType, setPaymentBillingType] = useState('UNDEFINED');
  const [paymentInstallments, setPaymentInstallments] = useState('1');

  const selectedDeal = deals.find((deal) => deal.id === selectedDealId) ?? null;
  const dealTotal = useMemo(
    () => dealItems.reduce((sum, item) => sum + item.subtotal_cents, 0),
    [dealItems]
  );

  const loadWorkspace = useCallback(async () => {
    const [catalogBody, dealsBody, quotesBody, asaasBody] = await Promise.all([
      jsonRequest('/api/commercial/catalog'),
      jsonRequest('/api/commercial/deals'),
      jsonRequest('/api/commercial/quotes'),
      jsonRequest('/api/commercial/asaas/connection'),
    ]);
    setCatalog(catalogBody.items ?? []);
    setDeals(dealsBody.deals ?? []);
    setQuotes(quotesBody.quotes ?? []);
    setConnection(asaasBody.connection ?? null);
    setSelectedDealId((current) => current || dealsBody.deals?.[0]?.id || '');
  }, []);

  const loadDealItems = useCallback(async (dealId: string) => {
    if (!dealId) {
      setDealItems([]);
      return;
    }
    const body = await jsonRequest(`/api/commercial/deals/${dealId}/items`);
    setDealItems(body.items ?? []);
  }, []);

  useEffect(() => {
    loadWorkspace()
      .catch((error) => toast.error(error.message))
      .finally(() => setLoading(false));
  }, [loadWorkspace]);

  useEffect(() => {
    loadDealItems(selectedDealId).catch((error) => toast.error(error.message));
  }, [loadDealItems, selectedDealId]);

  async function createCatalogItem() {
    setSaving('catalog');
    try {
      await jsonRequest('/api/commercial/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: catalogName,
          description: catalogDescription,
          itemType: catalogType,
          unit: catalogUnit,
          unitPrice: catalogPrice,
        }),
      });
      setCatalogName('');
      setCatalogDescription('');
      setCatalogPrice('');
      await loadWorkspace();
      toast.success('Item incluído no catálogo comercial.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Falha ao salvar.');
    } finally {
      setSaving('');
    }
  }

  async function toggleCatalogItem(item: CommercialCatalogItem) {
    setSaving(`catalog:${item.id}`);
    try {
      await jsonRequest(`/api/commercial/catalog/${item.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: !item.is_active }),
      });
      await loadWorkspace();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao atualizar.'
      );
    } finally {
      setSaving('');
    }
  }

  async function addDealItem() {
    if (!selectedDealId || !lineCatalogId) return;
    const selected = catalog.find((item) => item.id === lineCatalogId);
    if (!selected) return;
    setSaving('line');
    try {
      await jsonRequest(`/api/commercial/deals/${selectedDealId}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          catalogItemId: selected.id,
          description: selected.name,
          unit: selected.unit,
          unitPrice: String(selected.unit_price_cents / 100),
          quantity: lineQuantity,
          discountPercent: lineDiscount,
        }),
      });
      setLineCatalogId('');
      setLineQuantity('1');
      setLineDiscount('0');
      await loadDealItems(selectedDealId);
      toast.success('Item adicionado ao negócio.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao adicionar item.'
      );
    } finally {
      setSaving('');
    }
  }

  async function removeDealItem(item: DealLineItem) {
    setSaving(`line:${item.id}`);
    try {
      await jsonRequest(
        `/api/commercial/deals/${selectedDealId}/items/${item.id}`,
        {
          method: 'DELETE',
        }
      );
      await loadDealItems(selectedDealId);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao remover item.'
      );
    } finally {
      setSaving('');
    }
  }

  async function createQuote() {
    if (!selectedDealId) return;
    setSaving('quote');
    try {
      const body = await jsonRequest('/api/commercial/quotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          dealId: selectedDealId,
          expiresOn: quoteExpiresOn,
          discountAmount: quoteDiscount,
          notes: quoteNotes,
        }),
      });
      await navigator.clipboard.writeText(body.publicUrl);
      await loadWorkspace();
      setTab('quotes');
      toast.success('Proposta criada. O link público foi copiado.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao criar proposta.'
      );
    } finally {
      setSaving('');
    }
  }

  async function copyLink(url: string | null) {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    toast.success('Link copiado.');
  }

  async function publishNewVersion(quote: QuoteRow) {
    setSaving(`version:${quote.id}`);
    try {
      const body = await jsonRequest(
        `/api/commercial/quotes/${quote.id}/versions`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            expiresOn: quote.expires_on,
            discountAmount: String(quote.discount_cents / 100),
            notes: quote.notes || '',
          }),
        }
      );
      await navigator.clipboard.writeText(body.publicUrl);
      await loadWorkspace();
      toast.success('Nova versão publicada. O novo link foi copiado.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao publicar versão.'
      );
    } finally {
      setSaving('');
    }
  }

  async function connectAsaas() {
    setSaving('asaas');
    try {
      const body = await jsonRequest('/api/commercial/asaas/connection', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          apiKey: asaasKey,
          environment: asaasEnvironment,
          notificationEmail: asaasEmail,
        }),
      });
      setConnection(body.connection);
      setAsaasKey('');
      toast.success('Asaas conectado e webhook configurado.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao conectar.'
      );
    } finally {
      setSaving('');
    }
  }

  async function createPayment() {
    if (!paymentQuoteId) return;
    setSaving('payment');
    try {
      const body = await jsonRequest(
        `/api/commercial/quotes/${paymentQuoteId}/payment`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cpfCnpj: payerDocument,
            dueDate: paymentDueDate,
            billingType: paymentBillingType,
            installmentCount: Number(paymentInstallments),
          }),
        }
      );
      const invoiceUrl = body.payment?.invoice_url;
      toast.success(
        body.reused
          ? 'Cobrança já existente recuperada.'
          : 'Cobrança criada na conta Asaas da empresa.'
      );
      if (invoiceUrl) window.open(invoiceUrl, '_blank', 'noopener,noreferrer');
      setPaymentQuoteId('');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao criar cobrança.'
      );
    } finally {
      setSaving('');
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="text-primary size-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <div>
        <p className="text-primary text-sm font-semibold">DOMINA Avançado</p>
        <h1 className="text-foreground text-3xl font-bold">
          Catálogo, propostas e pagamentos
        </h1>
        <p className="text-muted-foreground mt-2 max-w-3xl text-sm">
          Monte a oferta do negócio, publique versões imutáveis, registre o
          aceite e cobre pela conta Asaas da própria empresa.
        </p>
      </div>

      <div className="border-border bg-card flex flex-wrap gap-2 rounded-2xl border p-2">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={cn(
                'flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium transition',
                tab === item.key
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              <Icon className="size-4" /> {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'catalog' ? (
        <div className="grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
          <Card>
            <CardHeader>
              <CardTitle>Novo item</CardTitle>
              <CardDescription>
                Catálogo comercial da empresa, separado da assinatura do DOMINA.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Nome</Label>
                <Input
                  value={catalogName}
                  onChange={(event) => setCatalogName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Descrição</Label>
                <Textarea
                  value={catalogDescription}
                  onChange={(event) =>
                    setCatalogDescription(event.target.value)
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Tipo</Label>
                  <select
                    className="analytics-input w-full"
                    value={catalogType}
                    onChange={(event) =>
                      setCatalogType(
                        event.target.value as 'product' | 'service'
                      )
                    }
                  >
                    <option value="service">Serviço</option>
                    <option value="product">Produto</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label>Unidade</Label>
                  <Input
                    value={catalogUnit}
                    onChange={(event) => setCatalogUnit(event.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Preço em reais</Label>
                <Input
                  inputMode="decimal"
                  placeholder="0,00"
                  value={catalogPrice}
                  onChange={(event) => setCatalogPrice(event.target.value)}
                />
              </div>
              <Button
                onClick={() => void createCatalogItem()}
                disabled={
                  saving === 'catalog' ||
                  !catalogName.trim() ||
                  !catalogPrice.trim()
                }
              >
                {saving === 'catalog' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}{' '}
                Adicionar ao catálogo
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Itens comerciais</CardTitle>
              <CardDescription>
                {catalog.length} item(ns), incluindo os pausados.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {catalog.length ? (
                catalog.map((item) => (
                  <div
                    key={item.id}
                    className="border-border flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-semibold">{item.name}</p>
                        <span className="bg-muted rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase">
                          {item.item_type === 'service' ? 'Serviço' : 'Produto'}
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-1 text-sm">
                        {formatMoney(item.unit_price_cents, item.currency)} /{' '}
                        {item.unit}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving === `catalog:${item.id}`}
                      onClick={() => void toggleCatalogItem(item)}
                    >
                      {item.is_active ? 'Pausar' : 'Ativar'}
                    </Button>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
                  O catálogo ainda está vazio.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'deal' ? (
        <div className="grid gap-5 xl:grid-cols-[0.75fr_1.25fr]">
          <Card>
            <CardHeader>
              <CardTitle>Composição do negócio</CardTitle>
              <CardDescription>
                Os itens permanecem editáveis até a publicação de cada versão.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Negócio</Label>
                <select
                  className="analytics-input w-full"
                  value={selectedDealId}
                  onChange={(event) => setSelectedDealId(event.target.value)}
                >
                  <option value="">Selecione</option>
                  {deals.map((deal) => (
                    <option key={deal.id} value={deal.id}>
                      {deal.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Item do catálogo</Label>
                <select
                  className="analytics-input w-full"
                  value={lineCatalogId}
                  onChange={(event) => setLineCatalogId(event.target.value)}
                >
                  <option value="">Selecione</option>
                  {catalog
                    .filter((item) => item.is_active)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ·{' '}
                        {formatMoney(item.unit_price_cents, item.currency)}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Quantidade</Label>
                  <Input
                    inputMode="decimal"
                    value={lineQuantity}
                    onChange={(event) => setLineQuantity(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Desconto (%)</Label>
                  <Input
                    inputMode="decimal"
                    value={lineDiscount}
                    onChange={(event) => setLineDiscount(event.target.value)}
                  />
                </div>
              </div>
              <Button
                onClick={() => void addDealItem()}
                disabled={
                  saving === 'line' || !selectedDealId || !lineCatalogId
                }
              >
                {saving === 'line' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}{' '}
                Adicionar item
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{selectedDeal?.title ?? 'Itens do negócio'}</CardTitle>
              <CardDescription>
                {selectedDeal?.contact_id
                  ? 'Pronto para receber itens e gerar proposta.'
                  : 'O negócio precisa de um contato para gerar proposta.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {dealItems.map((item) => (
                <div
                  key={item.id}
                  className="border-border flex items-center gap-3 rounded-xl border p-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{item.description}</p>
                    <p className="text-muted-foreground text-sm">
                      {formatQuantity(item.quantity_milli)} {item.unit} ·{' '}
                      {item.discount_bps / 100}% desc.
                    </p>
                  </div>
                  <p className="font-semibold">
                    {formatMoney(item.subtotal_cents)}
                  </p>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={saving === `line:${item.id}`}
                    onClick={() => void removeDealItem(item)}
                  >
                    <Trash2 className="size-4" />
                    <span className="sr-only">Remover item</span>
                  </Button>
                </div>
              ))}
              {!dealItems.length ? (
                <p className="text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
                  Nenhum item neste negócio.
                </p>
              ) : (
                <div className="flex justify-between border-t pt-4 text-lg font-bold">
                  <span>Total dos itens</span>
                  <span>{formatMoney(dealTotal)}</span>
                </div>
              )}
              <div className="border-border mt-5 space-y-3 rounded-xl border p-4">
                <p className="font-semibold">Publicar proposta</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Validade</Label>
                    <Input
                      type="date"
                      value={quoteExpiresOn}
                      onChange={(event) =>
                        setQuoteExpiresOn(event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Desconto geral (R$)</Label>
                    <Input
                      inputMode="decimal"
                      value={quoteDiscount}
                      onChange={(event) => setQuoteDiscount(event.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Observações</Label>
                  <Textarea
                    value={quoteNotes}
                    onChange={(event) => setQuoteNotes(event.target.value)}
                  />
                </div>
                <Button
                  onClick={() => void createQuote()}
                  disabled={
                    saving === 'quote' ||
                    !dealItems.length ||
                    !selectedDeal?.contact_id
                  }
                >
                  {saving === 'quote' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <FileText className="size-4" />
                  )}{' '}
                  Criar versão e copiar link
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'quotes' ? (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Propostas publicadas</CardTitle>
              <CardDescription>
                Cada nova publicação preserva as versões anteriores sem
                modificá-las.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {quotes.length ? (
                quotes.map((quote) => {
                  const deal = Array.isArray(quote.deal)
                    ? quote.deal[0]
                    : quote.deal;
                  return (
                    <div
                      key={quote.id}
                      className="border-border flex flex-col gap-4 rounded-2xl border p-4 lg:flex-row lg:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">
                            PROP-{String(quote.quote_number).padStart(6, '0')}
                          </p>
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-xs font-semibold',
                              quote.status === 'accepted'
                                ? 'bg-emerald-500/10 text-emerald-600'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {statusLabel(quote.status)}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-sm">
                          {deal?.title ?? 'Negócio'}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          Versão {quote.current_version} ·{' '}
                          {quote.versions.length} versão(ões) preservada(s)
                        </p>
                      </div>
                      <p className="text-lg font-bold">
                        {formatMoney(quote.total_cents, quote.currency)}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {quote.publicUrl ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void copyLink(quote.publicUrl)}
                            >
                              <Copy className="size-4" /> Copiar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              render={
                                <a
                                  href={quote.publicUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                />
                              }
                            >
                              <ExternalLink className="size-4" /> Abrir
                            </Button>
                          </>
                        ) : null}
                        {!['accepted', 'cancelled'].includes(quote.status) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={saving === `version:${quote.id}`}
                            onClick={() => void publishNewVersion(quote)}
                          >
                            {saving === `version:${quote.id}` ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <FileClock className="size-4" />
                            )}{' '}
                            Nova versão
                          </Button>
                        ) : null}
                        {quote.status === 'accepted' ? (
                          <Button
                            size="sm"
                            onClick={() => setPaymentQuoteId(quote.id)}
                          >
                            <CreditCard className="size-4" /> Cobrar
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
                  Nenhuma proposta publicada.
                </p>
              )}
            </CardContent>
          </Card>
          {paymentQuoteId ? (
            <Card>
              <CardHeader>
                <CardTitle>Gerar cobrança após aceite</CardTitle>
                <CardDescription>
                  A cobrança será criada diretamente na conta Asaas conectada
                  por esta empresa.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-4">
                <div className="space-y-2">
                  <Label>CPF/CNPJ do pagador</Label>
                  <Input
                    value={payerDocument}
                    onChange={(event) => setPayerDocument(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Vencimento</Label>
                  <Input
                    type="date"
                    value={paymentDueDate}
                    onChange={(event) => setPaymentDueDate(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Forma</Label>
                  <select
                    className="analytics-input w-full"
                    value={paymentBillingType}
                    onChange={(event) =>
                      setPaymentBillingType(event.target.value)
                    }
                  >
                    <option value="UNDEFINED">Pagador escolhe</option>
                    <option value="PIX">Pix</option>
                    <option value="BOLETO">Boleto</option>
                    <option value="CREDIT_CARD">Cartão</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label>Parcelas</Label>
                  <Input
                    type="number"
                    min="1"
                    max="21"
                    value={paymentInstallments}
                    onChange={(event) =>
                      setPaymentInstallments(event.target.value)
                    }
                  />
                </div>
                <div className="flex gap-2 md:col-span-4">
                  <Button
                    onClick={() => void createPayment()}
                    disabled={saving === 'payment'}
                  >
                    {saving === 'payment' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CreditCard className="size-4" />
                    )}{' '}
                    Confirmar e criar cobrança
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setPaymentQuoteId('')}
                  >
                    Cancelar
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === 'asaas' ? (
        <div className="grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="text-primary size-5" /> Isolamento
                financeiro
              </CardTitle>
              <CardDescription>
                As cobranças dos compradores nunca passam pela conta da DOMINA.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {connection ? (
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-5">
                  <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-5" /> Conta Asaas conectada
                  </div>
                  <p className="mt-2 text-sm text-emerald-700/80 dark:text-emerald-200/80">
                    Ambiente:{' '}
                    {String(connection.environment) === 'production'
                      ? 'Produção'
                      : 'Sandbox'}{' '}
                    · webhook automático ativo.
                  </p>
                </div>
              ) : (
                <div className="text-muted-foreground rounded-2xl border border-dashed p-6 text-sm">
                  Nenhuma conta Asaas conectada.
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>
                {connection ? 'Atualizar conexão' : 'Conectar Asaas'}
              </CardTitle>
              <CardDescription>
                A chave é enviada somente ao servidor, validada no Asaas e
                armazenada criptografada.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Ambiente</Label>
                <select
                  className="analytics-input w-full"
                  value={asaasEnvironment}
                  onChange={(event) =>
                    setAsaasEnvironment(
                      event.target.value as 'sandbox' | 'production'
                    )
                  }
                >
                  <option value="sandbox">Sandbox</option>
                  <option value="production">Produção</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label>Chave de API</Label>
                <Input
                  type="password"
                  autoComplete="off"
                  value={asaasKey}
                  onChange={(event) => setAsaasKey(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>E-mail para alertas do webhook</Label>
                <Input
                  type="email"
                  value={asaasEmail}
                  onChange={(event) => setAsaasEmail(event.target.value)}
                />
              </div>
              <Button
                onClick={() => void connectAsaas()}
                disabled={saving === 'asaas' || !asaasKey.trim()}
              >
                {saving === 'asaas' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="size-4" />
                )}{' '}
                Validar e conectar
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
