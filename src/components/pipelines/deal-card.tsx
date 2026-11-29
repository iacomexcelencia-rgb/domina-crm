'use client';

import type { Deal, PipelineStage } from '@/types';
import { Calendar, Check, Phone, StickyNote, X } from 'lucide-react';
import { formatCurrency } from '@/lib/currency';
import { useAuth } from '@/hooks/use-auth';
import glass from './pipeline-glass.module.css';

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function initials(name?: string, fallback?: string) {
  const source = (name || fallback || '?').trim();
  if (!source) return '?';
  return source.charAt(0).toUpperCase();
}

export function DealCard({ deal, stage, onEdit, isOverlay }: DealCardProps) {
  const assigneeLabel = deal.assignee?.full_name || null;
  const { canEditSettings, hasAdvancedFeature } = useAuth();
  const hasSalesActions = hasAdvancedFeature('sales_actions');

  return (
    <button
      type="button"
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the PointerSensor
        // requires 5px movement before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        onEdit(deal);
      }}
      className={`${glass.deal} ${isOverlay ? glass.dragging : ''} relative w-full cursor-pointer rounded-xl border p-3 text-left transition-shadow`}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-foreground flex-1 text-sm leading-snug font-semibold break-words">
          {deal.title}
        </h4>
        {deal.status === 'won' && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200">
            <Check className="h-3 w-3" />
            Ganho
          </span>
        )}
        {deal.status === 'lost' && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-800 dark:text-red-200">
            <X className="h-3 w-3" />
            Perdido
          </span>
        )}
      </div>

      {/* Phone row */}
      <div className="mt-2 flex items-center gap-2">
        <Phone className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
        <span className="text-muted-foreground truncate text-xs">
          {deal.contact?.phone || 'Telefone não informado'}
        </span>
      </div>

      {!!deal.contact?.tags?.length && (
        <div className="mt-2 flex min-w-0 flex-wrap gap-1">
          {deal.contact.tags.slice(0, 2).map((tag) => (
            <span
              key={tag.id}
              className="max-w-[120px] truncate rounded-full px-1.5 py-0.5 text-[9px] font-medium"
              style={{ backgroundColor: `${tag.color}20`, color: tag.color }}
              title={tag.name}
            >
              {tag.name}
            </span>
          ))}
          {deal.contact.tags.length > 2 && (
            <span className="bg-background/70 text-muted-foreground rounded-full px-1.5 py-0.5 text-[9px]">
              +{deal.contact.tags.length - 2}
            </span>
          )}
        </div>
      )}

      {deal.event_sales_summary && (
        <div className="bg-primary/5 mt-2 rounded-md px-2 py-1.5 text-[10px] leading-relaxed"
          title={deal.event_sales_summary}>
          <span className="text-primary font-semibold">SS27 · </span>
          <span className="text-foreground line-clamp-3">{deal.event_sales_summary}</span>
        </div>
      )}

      {deal.latest_note_text && (
        <div
          className="bg-background/50 mt-2 flex min-w-0 items-start gap-1.5 rounded-md px-2 py-1.5"
          title={deal.latest_note_text}
        >
          <StickyNote className="text-muted-foreground mt-0.5 size-3 shrink-0" />
          <span className="text-muted-foreground line-clamp-2 text-[10px] leading-relaxed">
            {deal.latest_note_text}
          </span>
        </div>
      )}

      <div className="mt-2 flex items-center justify-between">
        <span className="text-foreground text-sm font-bold tabular-nums">
          {canEditSettings ? formatCurrency(deal.value, deal.currency) : '—'}
        </span>
        {deal.expected_close_date && (
          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
            <Calendar className="h-3 w-3" />
            {formatDate(deal.expected_close_date)}
          </span>
        )}
      </div>

      {hasSalesActions ? (
        <div className="text-muted-foreground mt-2 flex items-center justify-between text-[10px]">
          <span>Score {deal.score ?? 0}</span>
          <span>Probabilidade {stage?.win_probability ?? 0}%</span>
        </div>
      ) : null}

      {assigneeLabel && (
        <div className="mt-2 flex items-center justify-end">
          <span
            title={assigneeLabel}
            className="bg-primary/15 text-primary flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold"
          >
            {initials(assigneeLabel)}
          </span>
        </div>
      )}
    </button>
  );
}
