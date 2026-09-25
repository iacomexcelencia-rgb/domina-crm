'use client';

import {
  Check,
  LayoutTemplate,
  Moon,
  Sparkles,
  Sun,
  SunMoon,
} from 'lucide-react';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import {
  MODES,
  NOVA_UI_ENABLED,
  UI_EXPERIENCES,
  type Mode,
  type UiExperience,
} from '@/lib/themes';
import { cn } from '@/lib/utils';
import { SettingsPanelHead } from './settings-panel-head';

const MODE_COPY: Record<
  Mode,
  { name: string; description: string; icon: typeof Sun }
> = {
  light: {
    name: 'Claro institucional',
    description: 'Branco-gelo, azul-marinho e detalhes oficiais do DOMINA.',
    icon: Sun,
  },
  dark: {
    name: 'Escuro institucional',
    description:
      'Superfícies azul-marinho com o mesmo azul e dourado da marca.',
    icon: Moon,
  },
};

export function AppearancePanel() {
  const { mode, setMode, experience, setExperience } = useTheme();
  const { profile, updateUiExperience } = useAuth();

  const pickExperience = async (next: UiExperience) => {
    if (next === experience || (next === 'nova' && !NOVA_UI_ENABLED)) return;
    const previous = experience;
    setExperience(next);
    if (profile && !(await updateUiExperience(next))) {
      setExperience(previous);
      toast.error('Não foi possível salvar a aparência');
      return;
    }
    toast.success(
      next === 'nova' ? 'Nova interface ativada' : 'Interface clássica ativada'
    );
  };

  return (
    <section className="animate-in fade-in-50 max-w-3xl duration-200">
      <SettingsPanelHead
        title="Aparência"
        description="Escolha a experiência e a luminosidade do CRM. Seus dados e funcionalidades permanecem iguais."
      />

      {NOVA_UI_ENABLED ? (
        <div className="mb-8 space-y-4">
          <h3 className="text-foreground flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="text-primary size-4" />
            Experiência visual
          </h3>
          <div
            role="radiogroup"
            aria-label="Experiência visual"
            className="grid max-w-2xl gap-3 sm:grid-cols-2"
          >
            {UI_EXPERIENCES.map((item) => (
              <ExperienceCard
                key={item}
                experience={item}
                isActive={item === experience}
                onPick={() => void pickExperience(item)}
              />
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-4">
        <h3 className="text-foreground flex items-center gap-2 text-sm font-semibold">
          <SunMoon className="text-muted-foreground size-4" />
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

      <div className="border-border mt-8 border-t pt-5">
        <div className="flex items-center gap-3">
          <span className="bg-primary size-3 rounded-full" aria-hidden />
          <span
            className="size-3 rounded-full bg-[oklch(0.72_0.135_82)]"
            aria-hidden
          />
          <div>
            <p className="text-foreground text-sm font-semibold">
              Paleta oficial DOMINA
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              Azul-marinho, azul elétrico, dourado e branco-gelo em todo o
              produto.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ExperienceCard({
  experience,
  isActive,
  onPick,
}: {
  experience: UiExperience;
  isActive: boolean;
  onPick: () => void;
}) {
  const nova = experience === 'nova';
  const Icon = nova ? Sparkles : LayoutTemplate;

  return (
    <button
      type="button"
      role="radio"
      onClick={onPick}
      aria-checked={isActive}
      className={cn(
        'bg-card relative flex min-h-32 items-start gap-3 overflow-hidden rounded-xl border p-4 text-left transition-all',
        isActive
          ? 'border-primary/60 ring-primary/20 ring-2'
          : 'border-border hover:border-primary/30 hover:-translate-y-0.5'
      )}
    >
      {nova ? (
        <span
          aria-hidden
          className="bg-primary/12 absolute -top-12 -right-12 size-28 rounded-full blur-2xl"
        />
      ) : null}
      <span className="bg-primary-soft text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-foreground flex items-center gap-2 text-sm font-semibold">
          {nova ? 'Nova interface' : 'Interface clássica'}
          {nova ? (
            <span className="rounded-full bg-[oklch(0.78_0.14_82/0.16)] px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-[oklch(0.72_0.14_82)] uppercase">
              Beta
            </span>
          ) : null}
        </span>
        <span className="text-muted-foreground mt-1 block text-xs leading-5">
          {nova
            ? 'Mais profundidade, movimento e hierarquia para operar o CRM.'
            : 'O visual original, simples e familiar do DOMINA.'}
        </span>
      </span>
      {isActive ? <Check className="text-primary size-4 shrink-0" /> : null}
    </button>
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
        'bg-card flex min-h-28 items-start gap-3 rounded-lg border p-4 text-left transition-colors',
        isActive
          ? 'border-primary/60 ring-primary/25 ring-2'
          : 'border-border hover:border-primary/30 hover:bg-muted/40'
      )}
    >
      <span className="bg-primary-soft text-primary flex size-10 shrink-0 items-center justify-center rounded-full">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-foreground block text-sm font-semibold">
          {copy.name}
        </span>
        <span className="text-muted-foreground mt-1 block text-xs leading-5">
          {copy.description}
        </span>
      </span>
      {isActive ? (
        <span className="bg-primary-soft text-primary inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
          <Check className="size-3" />
          Ativo
        </span>
      ) : null}
    </button>
  );
}
