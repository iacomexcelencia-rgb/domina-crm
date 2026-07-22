"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Target, XCircle } from "lucide-react";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import type {
  Deal,
  DealOutcomeCriterion,
  DealOutcomeType,
} from "@/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface DealOutcomeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal: Deal;
  outcomeType: DealOutcomeType;
  onSaved: () => void;
}

export function DealOutcomeDialog({
  open,
  onOpenChange,
  deal,
  outcomeType,
  onSaved,
}: DealOutcomeDialogProps) {
  const supabase = createClient();
  const [criteria, setCriteria] = useState<DealOutcomeCriterion[]>([]);
  const [criterionId, setCriterionId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isQualification = outcomeType === "qualification";

  const loadCriteria = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("deal_outcome_criteria")
      .select("*")
      .eq("outcome_type", outcomeType)
      .eq("is_active", true)
      .order("position")
      .order("name");

    setLoading(false);
    if (error) {
      toast.error("Não foi possível carregar os critérios");
      return;
    }
    const rows = (data ?? []) as DealOutcomeCriterion[];
    setCriteria(rows);
    setCriterionId((current) =>
      rows.some((criterion) => criterion.id === current)
        ? current
        : rows[0]?.id ?? "",
    );
  }, [outcomeType, supabase]);

  useEffect(() => {
    if (!open) return;
    // The dialog opening is the external event that starts the database sync.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadCriteria();
  }, [open, loadCriteria]);

  async function handleConfirm() {
    if (!criterionId) {
      toast.error("Selecione um critério antes de continuar");
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("record_deal_outcome", {
      p_deal_id: deal.id,
      p_criterion_id: criterionId,
      p_outcome_type: outcomeType,
    });
    setSaving(false);

    if (error) {
      toast.error(error.message || "Não foi possível classificar o lead");
      return;
    }

    toast.success(
      isQualification
        ? "Lead qualificado e movido para Qualificado"
        : "Lead desqualificado e movido para Desqualificados",
    );
    onOpenChange(false);
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            {isQualification ? (
              <Target className="h-5 w-5 text-primary" />
            ) : (
              <XCircle className="h-5 w-5 text-destructive" />
            )}
            <DialogTitle>
              {isQualification ? "Qualificar lead" : "Desqualificar lead"}
            </DialogTitle>
          </div>
          <DialogDescription>
            {isQualification
              ? "Informe por que este lead está qualificado. Ele será movido para a etapa Qualificado."
              : "Informe o motivo da perda. O lead continuará visível na etapa Desqualificados."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 py-2">
          <Label htmlFor="deal-outcome-criterion">
            {isQualification
              ? "Critério de qualificação"
              : "Critério de desqualificação"}
          </Label>
          <select
            id="deal-outcome-criterion"
            value={criterionId}
            onChange={(event) => setCriterionId(event.target.value)}
            disabled={loading || saving}
            className="h-10 w-full rounded-lg border border-border bg-muted px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
          >
            {loading && <option value="">Carregando critérios...</option>}
            {!loading && criteria.length === 0 && (
              <option value="">Nenhum critério ativo disponível</option>
            )}
            {criteria.map((criterion) => (
              <option key={criterion.id} value={criterion.id}>
                {criterion.name}
              </option>
            ))}
          </select>
          {criteria.find((criterion) => criterion.id === criterionId)
            ?.description && (
            <p className="text-xs text-muted-foreground">
              {
                criteria.find((criterion) => criterion.id === criterionId)
                  ?.description
              }
            </p>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant={isQualification ? "default" : "destructive"}
            onClick={handleConfirm}
            disabled={saving || loading || !criterionId}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isQualification ? "Confirmar qualificação" : "Confirmar perda"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
