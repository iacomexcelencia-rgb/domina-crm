'use client';

import { Check, Moon, Palette, Sparkles, Sun } from 'lucide-react';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { NOVA_UI_ENABLED, type Mode, type UiExperience } from '@/lib/themes';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';

const EXPERIENCE_OPTIONS: Array<{
  value: UiExperience;
  label: string;
  description: string;
}> = [
  {
    value: 'classic',
    label: 'Interface clássica',
    description: 'A experiência conhecida do DOMINA.',
  },
  {
    value: 'nova',
    label: 'Nova interface',
    description: 'Visual premium, mais fluido e expressivo.',
  },
];

const MODE_OPTIONS: Array<{
  value: Mode;
  label: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
];

export function AppearanceMenu({ className }: { className?: string }) {
  const { experience, setExperience, mode, setMode } = useTheme();
  const { profile, updateUiExperience } = useAuth();

  const changeExperience = async (
    next: UiExperience,
    showToast = true,
    force = false
  ) => {
    if (
      (!force && next === experience) ||
      (next === 'nova' && !NOVA_UI_ENABLED)
    )
      return;

    const previous = experience;
    setExperience(next);

    if (profile) {
      const saved = await updateUiExperience(next);
      if (!saved) {
        setExperience(previous);
        toast.error('Não foi possível salvar a aparência', {
          description: 'Sua interface anterior foi restaurada.',
        });
        return;
      }
    }

    if (showToast) {
      toast.success(
        next === 'nova'
          ? 'Nova interface ativada'
          : 'Interface clássica ativada',
        {
          description: 'A luminosidade escolhida foi preservada.',
          action: {
            label: 'Desfazer',
            onClick: () => void changeExperience(previous, false, true),
          },
        }
      );
    }
  };

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Abrir preferências de aparência"
        title="Aparência"
        className={cn(
          'text-muted-foreground hover:bg-muted hover:text-foreground relative flex size-10 items-center justify-center rounded-lg transition-colors',
          'nova:rounded-xl nova:border nova:border-white/10 nova:bg-white/5 nova:shadow-sm nova:backdrop-blur-xl nova:hover:bg-white/10',
          className
        )}
      >
        {experience === 'nova' ? (
          <Sparkles className="text-primary size-5" />
        ) : (
          <Palette className="size-5" />
        )}
        {experience === 'nova' ? (
          <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[oklch(0.78_0.14_82)] shadow-[0_0_8px_oklch(0.78_0.14_82)]" />
        ) : null}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={10}
        className="nova:rounded-2xl nova:border-white/10 nova:bg-popover/90 nova:shadow-2xl nova:backdrop-blur-2xl w-[min(22rem,calc(100vw-2rem))] gap-4 p-4"
      >
        <PopoverHeader>
          <PopoverTitle className="font-heading text-base font-semibold">
            Aparência
          </PopoverTitle>
          <PopoverDescription>
            Personalize a experiência sem alterar seus dados.
          </PopoverDescription>
        </PopoverHeader>

        {NOVA_UI_ENABLED ? (
          <div className="space-y-2">
            <p className="text-muted-foreground text-[11px] font-semibold tracking-[0.14em] uppercase">
              Interface
            </p>
            <div className="grid gap-2">
              {EXPERIENCE_OPTIONS.map((option) => {
                const active = option.value === experience;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void changeExperience(option.value)}
                    className={cn(
                      'flex min-h-16 items-start gap-3 rounded-xl border p-3 text-left transition-all',
                      active
                        ? 'border-primary/50 bg-primary/10 shadow-[0_10px_28px_-20px_var(--primary)]'
                        : 'border-border bg-card/70 hover:border-primary/25 hover:bg-muted/60'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {option.value === 'nova' ? (
                        <Sparkles className="size-4" />
                      ) : (
                        <Palette className="size-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="text-foreground flex items-center gap-2 text-sm font-semibold">
                        {option.label}
                        {option.value === 'nova' ? (
                          <span className="rounded-full bg-[oklch(0.78_0.14_82/0.16)] px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-[oklch(0.72_0.14_82)] uppercase">
                            Beta
                          </span>
                        ) : null}
                      </span>
                      <span className="text-muted-foreground mt-0.5 block text-xs leading-4">
                        {option.description}
                      </span>
                    </span>
                    {active ? (
                      <Check className="text-primary mt-1 size-4" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-muted-foreground text-[11px] font-semibold tracking-[0.14em] uppercase">
            Luminosidade
          </p>
          <div className="grid grid-cols-2 gap-2">
            {MODE_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = option.value === mode;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(option.value)}
                  className={cn(
                    'flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors',
                    active
                      ? 'border-primary/50 bg-primary/10 text-primary'
                      : 'border-border bg-card/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  <Icon className="size-4" />
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
