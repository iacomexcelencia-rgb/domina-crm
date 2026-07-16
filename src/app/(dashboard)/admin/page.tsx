"use client";

import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/hooks/use-auth";
import {
  getBillingLabel,
  type BillingPeriod,
  type BillingStatus,
} from "@/lib/billing/status";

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
}

function formatDate(value: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("pt-BR").format(new Date(value));
}

export default function AdminPage() {
  const { isPlatformAdmin, profileLoading } = useAuth();
  const [accounts, setAccounts] = useState<PlatformAccount[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAccounts = async () => {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/platform/accounts?q=${encodeURIComponent(query)}`);
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error ?? "Falha ao carregar contas");
      setLoading(false);
      return;
    }
    setAccounts(json.accounts ?? []);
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
        acc[account.billing_status] += 1;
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
      } satisfies Record<BillingStatus | "total", number>,
    );
  }, [accounts]);

  async function updateBilling(
    account: PlatformAccount,
    patch: Partial<Pick<PlatformAccount, "billing_status" | "billing_period" | "subscription_ends_at" | "manual_billing_note">>,
  ) {
    setSavingId(account.id);
    setError(null);
    const nextStatus = patch.billing_status ?? account.billing_status;
    const nextPeriod =
      nextStatus === "active"
        ? patch.billing_period ?? account.billing_period ?? "monthly"
        : null;

    const res = await fetch(`/api/platform/accounts/${account.id}/billing`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        billing_status: nextStatus,
        billing_period: nextPeriod,
        subscription_ends_at:
          patch.subscription_ends_at ?? account.subscription_ends_at,
        manual_billing_note:
          patch.manual_billing_note ?? account.manual_billing_note,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error ?? "Falha ao atualizar assinatura");
      setSavingId(null);
      return;
    }
    setAccounts((current) =>
      current.map((item) =>
        item.id === account.id ? { ...item, ...json.account } : item,
      ),
    );
    setSavingId(null);
  }

  if (profileLoading || loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground">
          Acesso restrito ao admin global do DOMINA CRM.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Admin global
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Controle manual de trials, assinaturas e contas vitalicias.
          </p>
        </div>
        <Button onClick={loadAccounts} variant="outline">
          <RefreshCw className="size-4" />
          Atualizar
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="py-4">
            <p className="text-xs text-muted-foreground">Contas</p>
            <p className="text-2xl font-semibold">{totals.total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs text-muted-foreground">Trial</p>
            <p className="text-2xl font-semibold">{totals.trialing}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs text-muted-foreground">Ativas</p>
            <p className="text-2xl font-semibold">{totals.active}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <p className="text-xs text-muted-foreground">Vitalicias</p>
            <p className="text-2xl font-semibold">{totals.lifetime}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="size-5 text-primary" />
            Contas empresariais
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex max-w-xl gap-2">
            <div className="relative flex-1">
              <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") loadAccounts();
                }}
                placeholder="Buscar por empresa, dono ou email"
                className="pl-9"
              />
            </div>
            <Button onClick={loadAccounts}>Buscar</Button>
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Empresa</TableHead>
                <TableHead>Dono</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead>Vencimento</TableHead>
                <TableHead>Nota</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell>
                    <div className="font-medium">{account.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {account.member_count} membro
                      {account.member_count === 1 ? "" : "s"}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div>{account.owner_name ?? "-"}</div>
                    <div className="text-xs text-muted-foreground">
                      {account.owner_email ?? "-"}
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
                        {(["trialing", "active", "past_due", "expired", "canceled", "lifetime"] as BillingStatus[]).map((status) => (
                          <SelectItem key={status} value={status}>
                            {getBillingLabel(status)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    {account.billing_status === "active" ? (
                      <Select
                        value={account.billing_period ?? "monthly"}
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
                        {account.billing_status === "lifetime"
                          ? "Sem vencimento"
                          : "Manual"}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="min-w-36">
                      <Input
                        type="date"
                        defaultValue={
                          account.subscription_ends_at
                            ? account.subscription_ends_at.slice(0, 10)
                            : ""
                        }
                        disabled={
                          savingId === account.id ||
                          account.billing_status === "lifetime"
                        }
                        onBlur={(event) => {
                          if (!event.target.value) return;
                          updateBilling(account, {
                            subscription_ends_at: event.target.value,
                          });
                        }}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        Trial: {formatDate(account.trial_ends_at)}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Label className="sr-only" htmlFor={`note-${account.id}`}>
                      Nota
                    </Label>
                    <Textarea
                      id={`note-${account.id}`}
                      defaultValue={account.manual_billing_note ?? ""}
                      disabled={savingId === account.id}
                      className="min-h-16 w-56"
                      onBlur={(event) =>
                        updateBilling(account, {
                          manual_billing_note: event.target.value,
                        })
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
