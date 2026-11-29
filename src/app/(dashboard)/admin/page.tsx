'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { SaasCommandCenter } from '@/components/platform/saas-command-center';
import { useAuth } from '@/hooks/use-auth';
import { MAIN_OWNER_ID } from '@/lib/auth/company-context';
import { OPERATION_360_PATH } from '@/lib/platform/operation-360';
import { OPERATION_360 } from '@/lib/billing/managed-contract';
import {
  getBillingLabel,
  isAccountEntitled,
  type BillingPeriod,
  type BillingStatus,
} from '@/lib/billing/status';
import {
  formatBrlFromCents,
  WHATSAPP_EXTRA_MONTHLY_CENTS,
} from '@/lib/billing/whatsapp-addons';

interface PlatformAccount {
  id: string;
  name: string;
  owner_email: string | null;
  owner_name: string | null;
  member_count: number;
  created_at: string;
  billing_status: BillingStatus;
  billing_period: BillingPeriod | null;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
  manual_billing_note: string | null;
  max_whatsapp_connections: number;
  advanced_enabled: boolean;
  advanced_features: Record<string, boolean>;
  managed_contract: { monthly_fee_cents: number; product_name: string } | null;
}

interface NewCompanyForm {
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  temporaryPassword: string;
  plan: 'standard' | typeof OPERATION_360.code;
  managedProductName: string;
}

const emptyNewCompanyForm: NewCompanyForm = {
  companyName: '',
  ownerName: '',
  ownerEmail: '',
  temporaryPassword: '',
  plan: 'standard',
  managedProductName: '',
};

const AVAILABLE_ADVANCED_FEATURES = [
  { key: 'broadcasts', label: 'Campanhas' },
  { key: 'automations', label: 'Automações' },
  { key: 'flows', label: 'Fluxos' },
  { key: 'agents', label: 'Agentes IA' },
  { key: 'sales_actions', label: 'Próxima ação comercial' },
  { key: 'crm_ai', label: 'IA gerenciada' },
  { key: 'advanced_analytics', label: 'Analytics avançado' },
  { key: 'google_integrations', label: 'Google e agendamento' },
  { key: 'commercial_proposals', label: 'Propostas comerciais' },
  { key: 'omnichannel', label: 'Omnichannel' },
] as const;

function generateTemporaryPassword() {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join(
    ''
  );
}

function formatDate(value: string | null) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Fortaleza',
  }).format(new Date(value));
}

function formatSubscriptionDateInput(value: string | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Fortaleza',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

function endOfSubscriptionDay(value: string) {
  return new Date(`${value}T23:59:59.999-03:00`).toISOString();
}

export default function AdminPage() {
  const { isPlatformAdmin, profileLoading, user } = useAuth();
  const [accounts, setAccounts] = useState<PlatformAccount[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [capabilitiesAvailable, setCapabilitiesAvailable] = useState(true);
  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [newCompanyForm, setNewCompanyForm] =
    useState<NewCompanyForm>(emptyNewCompanyForm);
  const [isolationConfirmed, setIsolationConfirmed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [creatingCompany, setCreatingCompany] = useState(false);
  const [newCompanyError, setNewCompanyError] = useState<string | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{
    companyName: string;
    email: string;
    password: string;
  } | null>(null);
  const [capabilityAccount, setCapabilityAccount] =
    useState<PlatformAccount | null>(null);
  const [capabilityAdvanced, setCapabilityAdvanced] = useState(false);
  const [capabilityFeatures, setCapabilityFeatures] = useState<
    Record<string, boolean>
  >({});
  const [capabilityReason, setCapabilityReason] = useState('');
  const [savingCapabilities, setSavingCapabilities] = useState(false);

  const loadAccounts = async () => {
    setLoading(true);
    setError(null);
    const res = await fetch(
      `/api/platform/accounts?q=${encodeURIComponent(query)}`
    );
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error ?? 'Falha ao carregar contas');
      setLoading(false);
      return;
    }
    setAccounts(json.accounts ?? []);
    setCapabilitiesAvailable(json.capabilities_available !== false);
    setLoading(false);
  };

  useEffect(() => {
    if (!profileLoading && isPlatformAdmin) {
      loadAccounts();
    } else if (!profileLoading) {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoading, isPlatformAdmin]);

  const totals = useMemo(() => {
    return accounts.reduce(
      (acc, account) => {
        acc.total += 1;
        if (
          (account.billing_status === 'active' ||
            account.billing_status === 'trialing') &&
          !isAccountEntitled(account)
        ) {
          acc.expired += 1;
        } else {
          acc[account.billing_status] += 1;
        }
        return acc;
      },
      {
        total: 0,
        trialing: 0,
        active: 0,
        past_due: 0,
        expired: 0,
        canceled: 0,
        lifetime: 0,
      } satisfies Record<BillingStatus | 'total', number>
    );
  }, [accounts]);

  async function updateBilling(
    account: PlatformAccount,
    patch: Partial<
      Pick<
        PlatformAccount,
        | 'billing_status'
        | 'billing_period'
        | 'subscription_ends_at'
        | 'manual_billing_note'
        | 'max_whatsapp_connections'
      >
    >
  ) {
    setSavingId(account.id);
    setError(null);
    const nextStatus = patch.billing_status ?? account.billing_status;
    const nextPeriod =
      nextStatus === 'active'
        ? (patch.billing_period ?? account.billing_period ?? 'monthly')
        : null;

    const res = await fetch(`/api/platform/accounts/${account.id}/billing`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        billing_status: nextStatus,
        billing_period: nextPeriod,
        subscription_ends_at:
          patch.subscription_ends_at ?? account.subscription_ends_at,
        manual_billing_note:
          patch.manual_billing_note ?? account.manual_billing_note,
        max_whatsapp_connections:
          patch.max_whatsapp_connections ?? account.max_whatsapp_connections,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error ?? 'Falha ao atualizar assinatura');
      setSavingId(null);
      return;
    }
    setAccounts((current) =>
      current.map((item) =>
        item.id === account.id ? { ...item, ...json.account } : item
      )
    );
    setSavingId(null);
  }

  function openCapabilities(account: PlatformAccount) {
    setCapabilityAccount(account);
    setCapabilityAdvanced(account.advanced_enabled);
    setCapabilityFeatures(account.advanced_features ?? {});
    setCapabilityReason('');
  }

  async function saveCapabilities() {
    if (!capabilityAccount || savingCapabilities) return;
    setSavingCapabilities(true);
    setError(null);

    const response = await fetch(
      `/api/platform/accounts/${capabilityAccount.id}/capabilities`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          advancedEnabled: capabilityAdvanced,
          features: Object.fromEntries(
            AVAILABLE_ADVANCED_FEATURES.map(({ key }) => [
              key,
              capabilityAdvanced && capabilityFeatures[key] === true,
            ])
          ),
          reason: capabilityReason || 'Alteração pela Central de comando',
        }),
      }
    );
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.capabilities) {
      setError(json?.error ?? 'Falha ao atualizar o acesso ao Avançado');
      setSavingCapabilities(false);
      return;
    }

    setAccounts((current) =>
      current.map((account) =>
        account.id === capabilityAccount.id
          ? {
              ...account,
              advanced_enabled: json.capabilities.products.advanced === true,
              advanced_features: json.capabilities.features,
            }
          : account
      )
    );
    setSavingCapabilities(false);
    setCapabilityAccount(null);
  }

  function resetNewCompanyDialog() {
    setNewCompanyForm(emptyNewCompanyForm);
    setIsolationConfirmed(false);
    setShowPassword(false);
    setCreatingCompany(false);
    setNewCompanyError(null);
    setCreatedCredentials(null);
  }

  async function createCompany(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isolationConfirmed || creatingCompany) return;

    setCreatingCompany(true);
    setNewCompanyError(null);
    const credentials = {
      companyName: newCompanyForm.companyName.trim(),
      email: newCompanyForm.ownerEmail.trim().toLowerCase(),
      password: newCompanyForm.temporaryPassword,
    };

    const response = await fetch('/api/platform/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...newCompanyForm,
        confirmIsolatedAccount: true,
      }),
    });
    const json = await response.json().catch(() => null);

    if (!response.ok) {
      setNewCompanyError(json?.error ?? 'Não foi possível criar a empresa.');
      setCreatingCompany(false);
      return;
    }

    setCreatedCredentials(credentials);
    setCreatingCompany(false);
    await loadAccounts();
  }

  if (profileLoading || loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="border-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
      </div>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-8 text-sm">
          Acesso restrito ao admin global do DOMINA CRM.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold tracking-tight">
            Central de comando do DOMINA
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Gestão executiva do SaaS, assinaturas e saúde dos clientes.
          </p>
        </div>
        <div className="flex gap-2">
          {user?.id === MAIN_OWNER_ID && (
            <Button render={<Link href={OPERATION_360_PATH} />} nativeButton={false} variant="outline">
              <Activity className="size-4" />
              Operação 360
            </Button>
          )}
          <Button onClick={loadAccounts} variant="outline">
            <RefreshCw className="size-4" />
            Atualizar
          </Button>
          <Button onClick={() => setNewCompanyOpen(true)}>
            <Plus className="size-4" />
            Nova empresa
          </Button>
        </div>
      </div>

      <Dialog
        open={newCompanyOpen}
        onOpenChange={(open) => {
          setNewCompanyOpen(open);
          if (!open) resetNewCompanyDialog();
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {createdCredentials ? (
            <>
              <DialogHeader>
                <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
                  <CheckCircle2 className="size-5" />
                </div>
                <DialogTitle>Empresa criada com isolamento total</DialogTitle>
                <DialogDescription>
                  O proprietário já pode entrar. A senha não foi salva no CRM;
                  copie os dados antes de fechar.
                </DialogDescription>
              </DialogHeader>
              <div className="bg-muted/40 space-y-3 rounded-xl border p-4">
                <div>
                  <p className="text-muted-foreground text-xs">Empresa</p>
                  <p className="font-medium">
                    {createdCredentials.companyName}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">E-mail</p>
                  <p className="font-medium">{createdCredentials.email}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">
                    Senha temporária
                  </p>
                  <p className="font-mono font-medium">
                    {createdCredentials.password}
                  </p>
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    navigator.clipboard.writeText(
                      `DOMINA CRM\nEmpresa: ${createdCredentials.companyName}\nE-mail: ${createdCredentials.email}\nSenha temporária: ${createdCredentials.password}`
                    )
                  }
                >
                  <Copy className="size-4" />
                  Copiar acesso
                </Button>
                <Button type="button" onClick={() => setNewCompanyOpen(false)}>
                  Concluir
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form onSubmit={createCompany} className="contents">
              <DialogHeader>
                <div className="bg-primary/10 text-primary mb-1 flex size-10 items-center justify-center rounded-full">
                  <Building2 className="size-5" />
                </div>
                <DialogTitle>Nova empresa</DialogTitle>
                <DialogDescription>
                  Cria uma conta independente com um proprietário. Este fluxo
                  não adiciona o cliente à sua empresa nem aos seus funis.
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="new-company-plan">Plano</Label>
                  <Select
                    value={newCompanyForm.plan}
                    onValueChange={(value) =>
                      setNewCompanyForm((current) => ({
                        ...current,
                        plan: value === OPERATION_360.code ? value : 'standard',
                      }))
                    }
                  >
                    <SelectTrigger id="new-company-plan" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="standard">DOMINA CRM</SelectItem>
                      <SelectItem value={OPERATION_360.code}>
                        {OPERATION_360.name} · {formatBrlFromCents(OPERATION_360.monthlyFeeCents)}/mês
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {newCompanyForm.plan === OPERATION_360.code && (
                  <div className="grid gap-2">
                    <Label htmlFor="new-managed-product">Produto da empresa</Label>
                    <Input
                      id="new-managed-product"
                      value={newCompanyForm.managedProductName}
                      onChange={(event) =>
                        setNewCompanyForm((current) => ({
                          ...current,
                          managedProductName: event.target.value,
                        }))
                      }
                      minLength={2}
                      maxLength={120}
                      required
                    />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="new-company-name">Nome da empresa</Label>
                  <Input
                    id="new-company-name"
                    value={newCompanyForm.companyName}
                    onChange={(event) =>
                      setNewCompanyForm((current) => ({
                        ...current,
                        companyName: event.target.value,
                      }))
                    }
                    maxLength={120}
                    required
                    autoFocus
                    placeholder="Ex.: JC Distribuidora"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="new-owner-name">Nome do proprietário</Label>
                  <Input
                    id="new-owner-name"
                    value={newCompanyForm.ownerName}
                    onChange={(event) =>
                      setNewCompanyForm((current) => ({
                        ...current,
                        ownerName: event.target.value,
                      }))
                    }
                    maxLength={120}
                    required
                    placeholder="Ex.: Carlos Diniz"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="new-owner-email">E-mail de acesso</Label>
                  <Input
                    id="new-owner-email"
                    type="email"
                    value={newCompanyForm.ownerEmail}
                    onChange={(event) =>
                      setNewCompanyForm((current) => ({
                        ...current,
                        ownerEmail: event.target.value,
                      }))
                    }
                    maxLength={254}
                    required
                    autoComplete="off"
                    placeholder="cliente@empresa.com"
                  />
                </div>
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="new-owner-password">Senha temporária</Label>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0"
                      onClick={() =>
                        setNewCompanyForm((current) => ({
                          ...current,
                          temporaryPassword: generateTemporaryPassword(),
                        }))
                      }
                    >
                      Gerar senha forte
                    </Button>
                  </div>
                  <div className="relative">
                    <Input
                      id="new-owner-password"
                      type={showPassword ? 'text' : 'password'}
                      value={newCompanyForm.temporaryPassword}
                      onChange={(event) =>
                        setNewCompanyForm((current) => ({
                          ...current,
                          temporaryPassword: event.target.value,
                        }))
                      }
                      minLength={6}
                      maxLength={72}
                      required
                      autoComplete="new-password"
                      className="pr-10"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-1/2 right-1 -translate-y-1/2"
                      onClick={() => setShowPassword((current) => !current)}
                      aria-label={
                        showPassword ? 'Ocultar senha' : 'Mostrar senha'
                      }
                    >
                      {showPassword ? (
                        <EyeOff className="size-4" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </Button>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Use pelo menos 6 caracteres. Recomende ao cliente trocar a
                    senha depois do primeiro acesso.
                  </p>
                </div>

                <label className="bg-muted/40 flex cursor-pointer items-start gap-3 rounded-xl border p-3">
                  <Checkbox
                    checked={isolationConfirmed}
                    onCheckedChange={(checked) =>
                      setIsolationConfirmed(checked === true)
                    }
                    className="mt-0.5"
                  />
                  <span className="text-sm leading-5">
                    Confirmo que quero criar uma empresa nova e isolada, com
                    dados, funis e contatos separados da minha conta atual.
                  </span>
                </label>

                {newCompanyError ? (
                  <div className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border p-3 text-sm">
                    {newCompanyError}
                  </div>
                ) : null}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setNewCompanyOpen(false)}
                  disabled={creatingCompany}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={!isolationConfirmed || creatingCompany}
                >
                  {creatingCompany ? (
                    <RefreshCw className="size-4 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  {creatingCompany ? 'Criando...' : 'Criar empresa'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!capabilityAccount}
        onOpenChange={(open) => {
          if (!open && !savingCapabilities) setCapabilityAccount(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Produtos e recursos da empresa</DialogTitle>
            <DialogDescription>
              {capabilityAccount?.name}. Nada é ativado automaticamente para
              contas existentes.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <label className="bg-muted/40 flex items-start gap-3 rounded-xl border p-4">
              <Checkbox
                checked={capabilityAdvanced}
                onCheckedChange={(checked) => {
                  const enabled = checked === true;
                  setCapabilityAdvanced(enabled);
                  if (!enabled) setCapabilityFeatures({});
                }}
              />
              <span>
                <span className="block text-sm font-medium">
                  DOMINA Avançado
                </span>
                <span className="text-muted-foreground block text-xs">
                  Libera apenas os recursos marcados abaixo.
                </span>
              </span>
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              {AVAILABLE_ADVANCED_FEATURES.map((feature) => (
                <label
                  key={feature.key}
                  className="flex items-center gap-3 rounded-lg border p-3 text-sm"
                >
                  <Checkbox
                    checked={
                      capabilityAdvanced &&
                      capabilityFeatures[feature.key] === true
                    }
                    disabled={!capabilityAdvanced}
                    onCheckedChange={(checked) =>
                      setCapabilityFeatures((current) => ({
                        ...current,
                        [feature.key]: checked === true,
                      }))
                    }
                  />
                  {feature.label}
                </label>
              ))}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="capability-reason">Motivo da alteração</Label>
              <Input
                id="capability-reason"
                value={capabilityReason}
                onChange={(event) => setCapabilityReason(event.target.value)}
                maxLength={500}
                placeholder="Ex.: homologação interna aprovada"
              />
              <p className="text-muted-foreground text-xs">
                A alteração, o responsável e o horário ficam registrados no
                histórico de auditoria.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCapabilityAccount(null)}
              disabled={savingCapabilities}
            >
              Cancelar
            </Button>
            <Button onClick={saveCapabilities} disabled={savingCapabilities}>
              {savingCapabilities ? 'Salvando...' : 'Salvar acesso'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Tabs defaultValue="overview" className="gap-5">
        <TabsList>
          <TabsTrigger value="overview">Visão executiva</TabsTrigger>
          <TabsTrigger value="accounts">Empresas e assinaturas</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <SaasCommandCenter />
        </TabsContent>

        <TabsContent value="accounts" className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <Card>
              <CardContent className="py-4">
                <p className="text-muted-foreground text-xs">Contas</p>
                <p className="text-2xl font-semibold">{totals.total}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4">
                <p className="text-muted-foreground text-xs">Temporários</p>
                <p className="text-2xl font-semibold">{totals.trialing}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4">
                <p className="text-muted-foreground text-xs">Ativas</p>
                <p className="text-2xl font-semibold">{totals.active}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4">
                <p className="text-muted-foreground text-xs">Vitalicias</p>
                <p className="text-2xl font-semibold">{totals.lifetime}</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldCheck className="text-primary size-5" />
                Contas empresariais
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex max-w-xl gap-2">
                <div className="relative flex-1">
                  <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') loadAccounts();
                    }}
                    placeholder="Buscar por empresa, dono ou email"
                    className="pl-9"
                  />
                </div>
                <Button onClick={loadAccounts}>Buscar</Button>
              </div>

              {error ? (
                <div className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border p-3 text-sm">
                  {error}
                </div>
              ) : null}

              {!capabilitiesAvailable ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  As configurações do produto Avançado ainda não estão
                  disponíveis neste banco. Empresas e assinaturas podem ser
                  consultadas e administradas normalmente.
                </div>
              ) : null}

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Empresa</TableHead>
                    <TableHead>Dono</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>Plano</TableHead>
                    <TableHead>Vencimento</TableHead>
                    <TableHead>WhatsApps</TableHead>
                    <TableHead>Nota</TableHead>
                    <TableHead className="text-right">Suporte</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accounts.map((account) => (
                    <TableRow key={account.id}>
                      <TableCell>
                        <div className="font-medium">{account.name}</div>
                        <div className="text-muted-foreground text-xs">
                          {account.member_count} membro
                          {account.member_count === 1 ? '' : 's'}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div>{account.owner_name ?? '-'}</div>
                        <div className="text-muted-foreground text-xs">
                          {account.owner_email ?? '-'}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={account.billing_status}
                          onValueChange={(value) =>
                            updateBilling(account, {
                              billing_status: value as BillingStatus,
                            })
                          }
                          disabled={savingId === account.id}
                        >
                          <SelectTrigger className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(
                              [
                                'trialing',
                                'active',
                                'past_due',
                                'expired',
                                'canceled',
                                'lifetime',
                              ] as BillingStatus[]
                            ).map((status) => (
                              <SelectItem key={status} value={status}>
                                {getBillingLabel(status)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {account.billing_status === 'active' &&
                        !isAccountEntitled(account) ? (
                          <p className="text-destructive mt-1 text-xs">
                            Acesso vencido em {formatDate(account.subscription_ends_at)}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openCapabilities(account)}
                          disabled={!capabilitiesAvailable}
                        >
                          <SlidersHorizontal className="size-4" />
                          {account.managed_contract?.product_name ??
                            (account.advanced_enabled ? 'Avançado' : 'Base')}
                        </Button>
                      </TableCell>
                      <TableCell>
                        {account.managed_contract ? (
                          <div className="min-w-36">
                            <Badge variant="outline">{OPERATION_360.name}</Badge>
                            <p className="mt-1 text-sm font-medium">
                              {formatBrlFromCents(account.managed_contract.monthly_fee_cents)}/mês
                            </p>
                            <p className="text-muted-foreground text-xs">Pagamento direto</p>
                          </div>
                        ) : account.billing_status === 'active' ? (
                          <Select
                            value={account.billing_period ?? 'monthly'}
                            onValueChange={(value) =>
                              updateBilling(account, {
                                billing_period: value as BillingPeriod,
                              })
                            }
                            disabled={savingId === account.id}
                          >
                            <SelectTrigger className="w-28">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="monthly">Mensal</SelectItem>
                              <SelectItem value="annual">Anual</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Badge variant="outline">
                            {account.billing_status === 'lifetime'
                              ? 'Sem vencimento'
                              : 'Manual'}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="min-w-36">
                          <Input
                            type="date"
                            defaultValue={formatSubscriptionDateInput(
                              account.subscription_ends_at
                            )}
                            disabled={
                              savingId === account.id ||
                              account.billing_status === 'lifetime'
                            }
                            onBlur={(event) => {
                              if (!event.target.value) return;
                              updateBilling(account, {
                                subscription_ends_at: endOfSubscriptionDay(
                                  event.target.value
                                ),
                              });
                            }}
                          />
                          <p className="text-muted-foreground mt-1 text-xs">
                            Temporário: {formatDate(account.trial_ends_at)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="w-28">
                          <Input
                            type="number"
                            min={1}
                            max={50}
                            defaultValue={account.max_whatsapp_connections || 1}
                            disabled={savingId === account.id}
                            onBlur={(event) => {
                              const value = Number(event.target.value);
                              if (
                                Number.isInteger(value) &&
                                value >= 1 &&
                                value <= 50 &&
                                value !== account.max_whatsapp_connections
                              ) {
                                void updateBilling(account, {
                                  max_whatsapp_connections: value,
                                });
                              }
                            }}
                          />
                          <p className="text-muted-foreground mt-1 text-xs">
                            + {formatBrlFromCents(WHATSAPP_EXTRA_MONTHLY_CENTS)}{' '}
                            por extra
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Label
                          className="sr-only"
                          htmlFor={`note-${account.id}`}
                        >
                          Nota
                        </Label>
                        <Textarea
                          id={`note-${account.id}`}
                          defaultValue={account.manual_billing_note ?? ''}
                          disabled={savingId === account.id}
                          className="min-h-16 w-56"
                          onBlur={(event) =>
                            updateBilling(account, {
                              manual_billing_note: event.target.value,
                            })
                          }
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          render={
                            <Link
                              href={`/admin/accounts/${account.id}/preview`}
                              prefetch={false}
                            />
                          }
                        >
                          <Eye className="size-4" />
                          Visualizar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
