'use client';

import { Moon, Palette, Sun } from 'lucide-react';

import { useTheme } from '@/hooks/use-theme';
import { type Mode } from '@/lib/themes';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';

const MODE_OPTIONS: Array<{ value: Mode; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
];

export function AppearanceMenu({ className }: { className?: string }) {
  const { mode, setMode } = useTheme();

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
        <Palette className="text-primary size-5" />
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
            Escolha a luminosidade da interface.
          </PopoverDescription>
        </PopoverHeader>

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
