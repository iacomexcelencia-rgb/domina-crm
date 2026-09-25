import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import type { ComponentType } from 'react';
import { cn } from '@/lib/utils';

interface MetricCardProps {
  title: string;
  /** Pre-formatted value for display (e.g. "42" or "$1,250"). */
  value: string;
  icon: ComponentType<{ className?: string }>;
  /**
   * Delta-mode secondary row: arrow + delta text. Omit when the metric
   * doesn't have a sensible comparison (e.g. total pipeline value).
   */
  delta?: {
    /** Positive / negative / zero drives arrow + color. */
    sign: number;
    /** Pre-formatted delta, e.g. "+3 vs yesterday". */
    label: string;
  };
  /** Used instead of `delta` when the metric has a static subtitle. */
  subtitle?: string;
}

export function MetricCard({
  title,
  value,
  icon: Icon,
  delta,
  subtitle,
}: MetricCardProps) {
  return (
    <div className="metric-card group border-border bg-card nova:rounded-2xl nova:border-white/10 nova:bg-card/88 nova:p-5 nova:shadow-[0_22px_60px_-42px_var(--nova-shadow)] nova:backdrop-blur-xl nova:transition-all nova:duration-200 nova:hover:-translate-y-1 nova:hover:border-primary/25 nova:hover:shadow-[0_28px_70px_-40px_var(--nova-shadow)] relative overflow-hidden rounded-xl border p-5">
      <div className="bg-primary/10 nova:block pointer-events-none absolute -top-12 -right-12 hidden size-28 rounded-full blur-2xl" />
      <div className="flex items-start justify-between">
        <p className="text-muted-foreground text-sm font-medium">{title}</p>
        <div className="bg-muted text-muted-foreground nova:size-10 nova:rounded-xl nova:bg-primary/10 nova:text-primary nova:ring-1 nova:ring-primary/10 flex h-8 w-8 items-center justify-center rounded-lg">
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p className="text-foreground nova:font-heading nova:text-[32px] nova:tracking-[-0.04em] mt-3 text-[28px] leading-none font-bold tabular-nums">
        {value}
      </p>
      {delta ? (
        <DeltaRow sign={delta.sign} label={delta.label} />
      ) : subtitle ? (
        <p className="text-muted-foreground mt-2 text-sm">{subtitle}</p>
      ) : null}
    </div>
  );
}

function DeltaRow({ sign, label }: { sign: number; label: string }) {
  const tone =
    sign > 0
      ? 'text-primary'
      : sign < 0
        ? 'text-red-400'
        : 'text-muted-foreground';
  const Arrow = sign > 0 ? ArrowUp : sign < 0 ? ArrowDown : Minus;
  return (
    <div className={cn('mt-2 flex items-center gap-1 text-sm', tone)}>
      <Arrow className="h-4 w-4" aria-hidden />
      <span className="tabular-nums">{label}</span>
    </div>
  );
}
