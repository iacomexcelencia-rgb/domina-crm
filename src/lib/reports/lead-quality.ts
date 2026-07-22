export type LeadQualityOutcomeType = "qualification" | "disqualification";

export interface LeadQualityEventRow {
  id: string;
  outcome_type: LeadQualityOutcomeType;
  created_at: string;
  criterion?: { id?: string; name?: string } | null;
  deal?: { id?: string; title?: string } | null;
  contact?: { id?: string; name?: string | null; phone?: string | null } | null;
}

export interface LeadQualityCriterionSummary {
  name: string;
  count: number;
  percentage: number;
}

export interface LeadQualityReportSummary {
  total: number;
  qualificationCount: number;
  disqualificationCount: number;
  qualification: LeadQualityCriterionSummary[];
  disqualification: LeadQualityCriterionSummary[];
}

export function aggregateLeadQualityEvents(
  events: LeadQualityEventRow[],
): LeadQualityReportSummary {
  const totals: Record<LeadQualityOutcomeType, Map<string, number>> = {
    qualification: new Map(),
    disqualification: new Map(),
  };

  for (const event of events) {
    const name = event.criterion?.name?.trim() || "Critério removido";
    const bucket = totals[event.outcome_type];
    bucket.set(name, (bucket.get(name) ?? 0) + 1);
  }

  const qualificationCount = events.filter(
    (event) => event.outcome_type === "qualification",
  ).length;
  const disqualificationCount = events.length - qualificationCount;

  function summarize(
    type: LeadQualityOutcomeType,
    typeTotal: number,
  ): LeadQualityCriterionSummary[] {
    return Array.from(totals[type], ([name, count]) => ({
      name,
      count,
      percentage: typeTotal > 0 ? Math.round((count / typeTotal) * 1000) / 10 : 0,
    })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  return {
    total: events.length,
    qualificationCount,
    disqualificationCount,
    qualification: summarize("qualification", qualificationCount),
    disqualification: summarize("disqualification", disqualificationCount),
  };
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export function leadQualityEventsToCsv(events: LeadQualityEventRow[]): string {
  const header = [
    "Data",
    "Classificação",
    "Critério",
    "Negócio",
    "Contato",
    "Telefone",
  ];
  const rows = events.map((event) => [
    new Date(event.created_at).toLocaleString("pt-BR", {
      timeZone: "America/Fortaleza",
    }),
    event.outcome_type === "qualification" ? "Qualificação" : "Desqualificação",
    event.criterion?.name ?? "Critério removido",
    event.deal?.title ?? "",
    event.contact?.name ?? "",
    event.contact?.phone ?? "",
  ]);

  return `\uFEFF${[header, ...rows]
    .map((row) => row.map(csvCell).join(";"))
    .join("\r\n")}`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function summaryRows(items: LeadQualityCriterionSummary[]): string {
  if (items.length === 0) {
    return '<tr><td colspan="3" style="padding:12px;color:#64748b">Nenhum registro no período.</td></tr>';
  }
  return items
    .map(
      (item) => `<tr>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.name)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:center">${item.count}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;text-align:right">${item.percentage.toLocaleString("pt-BR")}%</td>
      </tr>`,
    )
    .join("");
}

export function renderLeadQualityEmail(input: {
  accountName: string;
  reportDate: string;
  summary: LeadQualityReportSummary;
  appUrl: string;
}): string {
  const { accountName, reportDate, summary, appUrl } = input;
  return `<!doctype html>
  <html lang="pt-BR"><body style="margin:0;background:#f3f6fb;font-family:Arial,sans-serif;color:#0b1739">
    <div style="max-width:720px;margin:0 auto;padding:28px 16px">
      <div style="background:#ffffff;border:1px solid #dbe3f0;border-radius:8px;overflow:hidden">
        <div style="padding:24px;background:#0b1739;color:#ffffff">
          <div style="font-size:12px;letter-spacing:1px;color:#d4af37">DOMINA CRM</div>
          <h1 style="margin:8px 0 4px;font-size:24px">Qualidade dos leads</h1>
          <p style="margin:0;color:#cbd5e1">${escapeHtml(accountName)} · ${escapeHtml(reportDate)}</p>
        </div>
        <div style="padding:24px">
          <table width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:24px">
            <tr>
              <td style="padding:16px;background:#edf4ff;border-radius:6px"><strong style="font-size:22px">${summary.qualificationCount}</strong><br><span style="color:#475569">qualificados</span></td>
              <td width="12"></td>
              <td style="padding:16px;background:#fff1f2;border-radius:6px"><strong style="font-size:22px">${summary.disqualificationCount}</strong><br><span style="color:#475569">desqualificados</span></td>
            </tr>
          </table>
          <h2 style="font-size:17px">Critérios de qualificação</h2>
          <table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:6px;border-collapse:separate;overflow:hidden">${summaryRows(summary.qualification)}</table>
          <h2 style="margin-top:28px;font-size:17px">Critérios de desqualificação</h2>
          <table width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:6px;border-collapse:separate;overflow:hidden">${summaryRows(summary.disqualification)}</table>
          <p style="margin:28px 0 0"><a href="${escapeHtml(appUrl)}/pipelines" style="display:inline-block;background:#246bfd;color:#ffffff;text-decoration:none;padding:11px 16px;border-radius:6px">Abrir o DOMINA CRM</a></p>
        </div>
      </div>
    </div>
  </body></html>`;
}
