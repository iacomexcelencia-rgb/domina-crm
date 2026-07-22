"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, Plus, XCircle } from "lucide-react";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { DealOutcomeCriterion, DealOutcomeType } from "@/types";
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

interface OutcomeCriteriaManagerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function OutcomeCriteriaManager({
  open,
  onOpenChange,
}: OutcomeCriteriaManagerProps) {
  const supabase = createClient();
  const { accountId } = useAuth();
  const [criteria, setCriteria] = useState<DealOutcomeCriterion[]>([]);
  const [activeType, setActiveType] =
    useState<DealOutcomeType>("qualification");
  const [newName, setNewName] = useState("");
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadCriteria = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("deal_outcome_criteria")
      .select("*")
      .eq("account_id", accountId)
      .order("outcome_type")
      .order("position")
      .order("name");
    setLoading(false);
    if (error) {
      toast.error("Não foi possível carregar os critérios");
      return;
    }
    setCriteria((data ?? []) as DealOutcomeCriterion[]);
  }, [accountId, supabase]);

  useEffect(() => {
    // The dialog opening is the external event that starts the database sync.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void loadCriteria();
  }, [open, loadCriteria]);

  const visibleCriteria = useMemo(
    () => criteria.filter((criterion) => criterion.outcome_type === activeType),
    [criteria, activeType],
  );

  async function handleCreate() {
    const name = newName.trim();
    if (!accountId || name.length < 2) return;
    setCreating(true);
    const maxPosition = visibleCriteria.reduce(
      (current, criterion) => Math.max(current, criterion.position),
      0,
    );
    const { error } = await supabase.from("deal_outcome_criteria").insert({
      account_id: accountId,
      outcome_type: activeType,
      name,
      position: maxPosition + 10,
    });
    setCreating(false);
    if (error) {
      toast.error(
        error.code === "23505"
          ? "Já existe um critério com esse nome"
          : "Não foi possível criar o critério",
      );
      return;
    }
    setNewName("");
    toast.success("Critério criado");
    await loadCriteria();
  }

  async function handleToggle(criterion: DealOutcomeCriterion) {
    setUpdatingId(criterion.id);
    const { error } = await supabase
      .from("deal_outcome_criteria")
      .update({ is_active: !criterion.is_active })
      .eq("id", criterion.id);
    setUpdatingId(null);
    if (error) {
      toast.error("Não foi possível atualizar o critério");
      return;
    }
    setCriteria((current) =>
      current.map((item) =>
        item.id === criterion.id
          ? { ...item, is_active: !item.is_active }
          : item,
      ),
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Critérios de qualidade dos leads</DialogTitle>
          <DialogDescription>
            Padronize os motivos usados pela equipe. Critérios inativos deixam de
            aparecer nas confirmações, mas permanecem nos relatórios antigos.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeType}
          onValueChange={(value) => {
            setActiveType(value as DealOutcomeType);
            setNewName("");
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="qualification">Qualificação</TabsTrigger>
            <TabsTrigger value="disqualification">Desqualificação</TabsTrigger>
          </TabsList>
          {(["qualification", "disqualification"] as DealOutcomeType[]).map(
            (type) => (
              <TabsContent key={type} value={type} className="mt-4 space-y-4">
                <div className="grid gap-2">
                  <Label htmlFor={`new-${type}`}>
                    Novo critério de {type === "qualification" ? "qualificação" : "desqualificação"}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id={`new-${type}`}
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                      placeholder="Digite um critério objetivo"
                      maxLength={80}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void handleCreate();
                      }}
                    />
                    <Button
                      type="button"
                      onClick={handleCreate}
                      disabled={creating || newName.trim().length < 2}
                    >
                      {creating ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Criar
                    </Button>
                  </div>
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {loading ? (
                    <div className="flex items-center justify-center py-10 text-muted-foreground">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Carregando critérios
                    </div>
                  ) : visibleCriteria.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
                      Nenhum critério cadastrado.
                    </p>
                  ) : (
                    visibleCriteria.map((criterion) => (
                      <div
                        key={criterion.id}
                        className="flex min-h-14 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2"
                      >
                        {type === "qualification" ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-destructive" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">
                            {criterion.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {criterion.is_default ? "Critério padrão" : "Critério personalizado"}
                          </p>
                        </div>
                        <Switch
                          checked={criterion.is_active}
                          onCheckedChange={() => void handleToggle(criterion)}
                          disabled={updatingId === criterion.id}
                          aria-label={`${criterion.is_active ? "Desativar" : "Ativar"} ${criterion.name}`}
                        />
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>
            ),
          )}
        </Tabs>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Concluir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
