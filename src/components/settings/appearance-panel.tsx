"use client";

import { Check, Moon, Sun, SunMoon } from "lucide-react";

import { useTheme } from "@/hooks/use-theme";
import { MODES, type Mode } from "@/lib/themes";
import { cn } from "@/lib/utils";
import { SettingsPanelHead } from "./settings-panel-head";

const MODE_COPY: Record<
  Mode,
  { name: string; description: string; icon: typeof Sun }
> = {
  light: {
    name: "Claro institucional",
    description: "Branco-gelo, azul-marinho e detalhes oficiais do DOMINA.",
    icon: Sun,
  },
  dark: {
    name: "Escuro institucional",
    description: "Superfícies azul-marinho com o mesmo azul e dourado da marca.",
    icon: Moon,
  },
};

export function AppearancePanel() {
  const { mode, setMode } = useTheme();

  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="Aparência"
        description="Escolha a luminosidade do CRM. A identidade visual DOMINA permanece a mesma nos dois modos."
      />

      <div className="space-y-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <SunMoon className="size-4 text-muted-foreground" />
          Modo de exibição
        </h3>

        <div
          role="radiogroup"
          aria-label="Modo de exibição"
          className="grid max-w-2xl gap-3 sm:grid-cols-2"
        >
          {MODES.map((item) => (
            <ModeCard
              key={item}
              mode={item}
              isActive={item === mode}
              onPick={() => setMode(item)}
            />
          ))}
        </div>
      </div>

      <div className="mt-8 border-t border-border pt-5">
        <div className="flex items-center gap-3">
          <span className="size-3 rounded-full bg-primary" aria-hidden />
          <span className="size-3 rounded-full bg-[oklch(0.72_0.135_82)]" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-foreground">Paleta oficial DOMINA</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Azul-marinho, azul elétrico, dourado e branco-gelo em todo o produto.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ModeCard({
  mode,
  isActive,
  onPick,
}: {
  mode: Mode;
  isActive: boolean;
  onPick: () => void;
}) {
  const copy = MODE_COPY[mode];
  const Icon = copy.icon;

  return (
    <button
      type="button"
      role="radio"
      onClick={onPick}
      aria-checked={isActive}
      aria-label={`Usar ${copy.name.toLowerCase()}`}
      className={cn(
        "flex min-h-28 items-start gap-3 rounded-lg border bg-card p-4 text-left transition-colors",
        isActive
          ? "border-primary/60 ring-2 ring-primary/25"
          : "border-border hover:border-primary/30 hover:bg-muted/40",
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">{copy.name}</span>
        <span className="mt-1 block text-xs leading-5 text-muted-foreground">
          {copy.description}
        </span>
      </span>
      {isActive ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
          <Check className="size-3" />
          Ativo
        </span>
      ) : null}
    </button>
  );
}
