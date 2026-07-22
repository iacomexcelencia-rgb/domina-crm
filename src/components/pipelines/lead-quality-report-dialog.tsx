"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, Mail, Settings2 } from "lucide-react";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  aggregateLeadQualityEvents,
  leadQualityEventsToCsv,
  type LeadQualityEventRow,
  type LeadQualityCriterionSummary,
} from "@/lib/reports/lead-quality";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface LeadQualityReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  canConfigure: boolean;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfDayIso(value: string): string {
  return new Date(`${value}T00:00:00-03:00`).toISOString();
}

function nextDayIso(value: string): string {
  const date = new Date(`${value}T00:00:00-03:00`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

function CriterionTable({
  title,
  items,
}: {
  title: string;
  items: LeadQualityCriterionSummary[];
}) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
          Nenhum registro no período.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.name} className="rounded-lg border border-border bg-card p-3">
              <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium text-foreground">
                  {item.name}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {item.count} · {item.percentage.toLocaleString("pt-BR")}%
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function LeadQualityReportDialog({
  open,
  onOpenChange,
  pipelineId,
  canConfigure,
}: LeadQualityReportDialogProps) {
  const supabase = createClient();
  const { accountId } = useAuth();
  const today = useMemo(() => new Date(), []);
  const sevenDaysAgo = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() - 6);
    return date;
  }, []);
  const [startDate, setStartDate] = useState(isoDate(sevenDaysAgo));
  const [endDate, setEndDate] = useState(isoDate(today));
  const [events, setEvents] = useState<LeadQualityEventRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [recipients, setRecipients] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const loadReport = useCallback(async () => {
    if (!pipelineId || !startDate || !endDate) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("deal_outcome_events")
      .select(
        "id,outcome_type,created_at,criterion:deal_outcome_criteria(id,name),deal:deals(id,title),contact:contacts(id,name,phone)",
      )
      .eq("pipeline_id", pipelineId)
      .gte("created_at", startOfDayIso(startDate))
      .lt("created_at", nextDayIso(endDate))
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) {
      toast.error("Não foi possível carregar o relatório");
      return;
    }
    setEvents((data ?? []) as unknown as LeadQualityEventRow[]);
  }, [endDate, pipelineId, startDate, supabase]);

  const loadSettings = useCallback(async () => {
    if (!accountId || !canConfigure) return;
    const { data } = await supabase
      .from("lead_quality_report_settings")
      .select("enabled,recipients")
      .eq("account_id", accountId)
      .maybeSingle();
    setEnabled(Boolean(data?.enabled));
    setRecipients(((data?.recipients as string[] | null) ?? []).join("\n"));
  }, [accountId, canConfigure, supabase]);

  useEffect(() => {
    if (!open) return;
    // The dialog opening is the external event that starts both database syncs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void Promise.all([loadReport(), loadSettings()]);
  }, [open, loadReport, loadSettings]);

  const summary = useMemo(() => aggregateLeadQualityEvents(events), [events]);

  function handleDownload() {
    const csv = leadQualityEventsToCsv(events);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `qualidade-leads-${startDate}-${endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleSaveSettings() {
    if (!accountId) return;
    const emails = Array.from(
      new Set(
        recipients
          .split(/[\s,;]+/)
          .map((email) => email.trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    const invalid = emails.find((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
    if (invalid) {
      toast.error(`E-mail inválido: ${invalid}`);
      return;
    }
    if (enabled && emails.length === 0) {
      toast.error("Informe ao menos um destinatário para ativar o envio diário");
      return;
    }

    setSavingSettings(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const { error } = await supabase.from("lead_quality_report_settings").upsert({
      account_id: accountId,
      enabled,
      recipients: emails,
      timezone: "America/Fortaleza",
      send_hour: 8,
      updated_by: session?.user.id ?? null,
      updated_at: new Date().toISOString(),
    });
    setSavingSettings(false);
    if (error) {
      toast.error("Não foi possível salvar o envio diário");
      return;
    }
    toast.success("Configuração do relatório diário salva");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Qualidade dos leads</DialogTitle>
          <DialogDescription>
            Acompanhe e compartilhe os critérios usados pela equipe comercial.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="report">
          <TabsList className={`grid w-full ${canConfigure ? "grid-cols-2" : "grid-cols-1"}`}>
            <TabsTrigger value="report">Relatório</TabsTrigger>
            {canConfigure && <TabsTrigger value="delivery">Envio diário</TabsTrigger>}
          </TabsList>

          <TabsContent value="report" className="mt-4 space-y-5">
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="quality-start">De</Label>
                <Input id="quality-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="quality-end">Até</Label>
                <Input id="quality-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
              </div>
              <Button type="button" variant="outline" onClick={() => void loadReport()} disabled={loading}>
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Atualizar
              </Button>
              <Button type="button" variant="outline" onClick={handleDownload} disabled={events.length === 0}>
                <Download className="h-4 w-4" />
                Exportar CSV
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                <p className="text-2xl font-semibold text-foreground">{summary.qualificationCount}</p>
                <p className="text-sm text-muted-foreground">Leads qualificados</p>
              </div>
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
                <p className="text-2xl font-semibold text-foreground">{summary.disqualificationCount}</p>
                <p className="text-sm text-muted-foreground">Leads desqualificados</p>
              </div>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <CriterionTable title="Critérios de qualificação" items={summary.qualification} />
              <CriterionTable title="Critérios de desqualificação" items={summary.disqualification} />
            </div>
          </TabsContent>

          {canConfigure && (
            <TabsContent value="delivery" className="mt-4 space-y-5">
              <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-card p-4">
                <div>
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <Mail className="h-4 w-4 text-primary" />
                    Enviar relatório diariamente
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Resumo do dia anterior, todos os dias às 8h no horário de Fortaleza.
                  </p>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Ativar envio diário" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="quality-recipients">Destinatários</Label>
                <textarea
                  id="quality-recipients"
                  value={recipients}
                  onChange={(event) => setRecipients(event.target.value)}
                  placeholder="trafego@empresa.com.br\ngestao@empresa.com.br"
                  className="min-h-28 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
                <p className="text-xs text-muted-foreground">
                  Informe um ou mais e-mails, separados por vírgula ou linha.
                </p>
              </div>
              <Button type="button" onClick={() => void handleSaveSettings()} disabled={savingSettings}>
                {savingSettings ? <Loader2 className="h-4 w-4 animate-spin" /> : <Settings2 className="h-4 w-4" />}
                Salvar envio diário
              </Button>
            </TabsContent>
          )}
        </Tabs>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
