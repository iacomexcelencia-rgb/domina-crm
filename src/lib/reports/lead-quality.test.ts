import { describe, expect, it } from "vitest";

import {
  aggregateLeadQualityEvents,
  leadQualityEventsToCsv,
  type LeadQualityEventRow,
} from "./lead-quality";

const events: LeadQualityEventRow[] = [
  {
    id: "1",
    outcome_type: "qualification",
    created_at: "2026-07-22T12:00:00.000Z",
    criterion: { id: "c1", name: "Perfil ideal" },
    deal: { id: "d1", title: "Empresa A" },
    contact: { id: "p1", name: "Ana", phone: "+5579999999999" },
  },
  {
    id: "2",
    outcome_type: "disqualification",
    created_at: "2026-07-22T13:00:00.000Z",
    criterion: { id: "c2", name: "Sem orçamento" },
  },
  {
    id: "3",
    outcome_type: "disqualification",
    created_at: "2026-07-22T14:00:00.000Z",
    criterion: { id: "c2", name: "Sem orçamento" },
  },
];

describe("lead quality report", () => {
  it("aggregates outcomes and percentages by criterion", () => {
    const summary = aggregateLeadQualityEvents(events);

    expect(summary.total).toBe(3);
    expect(summary.qualificationCount).toBe(1);
    expect(summary.disqualificationCount).toBe(2);
    expect(summary.qualification).toEqual([
      { name: "Perfil ideal", count: 1, percentage: 100 },
    ]);
    expect(summary.disqualification).toEqual([
      { name: "Sem orçamento", count: 2, percentage: 100 },
    ]);
  });

  it("exports a UTF-8 CSV suitable for Brazilian spreadsheets", () => {
    const csv = leadQualityEventsToCsv(events);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Classificação"');
    expect(csv).toContain('"Perfil ideal"');
    expect(csv).toContain('"+5579999999999"');
  });
});
