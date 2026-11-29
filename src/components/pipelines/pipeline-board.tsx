'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  pointerWithin,
  rectIntersection,
  type DragEndEvent,
  type CollisionDetection,
} from '@dnd-kit/core';
import type { Deal, PipelineStage, Tag } from '@/types';
import { DealCard } from './deal-card';
import glass from './pipeline-glass.module.css';
import { Button } from '@/components/ui/button';
import {
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Plus,
  Tags,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  buildDealSearchIndex,
  filterBoardDealsByTags,
  searchBoardDeals,
  stagePage,
  DEALS_PER_COLUMN,
} from '@/lib/deals/board-view';

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  onDealMoved: (
    dealId: string,
    newStageId: string,
    note?: string
  ) => void | Promise<void>;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}

export function PipelineBoard({
  stages,
  deals,
  onDealMoved,
  onAddDeal,
  onEditDeal,
}: PipelineBoardProps) {
  const { defaultCurrency, canEditSettings, canSendMessages } = useAuth();
  const [moveRequest, setMoveRequest] = useState<{
    dealId: string;
    fromStageId: string;
  } | null>(null);
  const [targetStageId, setTargetStageId] = useState('');
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const moveLock = useRef(false);
  const [query, setQuery] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const boardRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const deferredQuery = useDeferredValue(query);
  const searchIndex = useMemo(() => buildDealSearchIndex(deals), [deals]);
  const availableTags = useMemo(() => {
    const tags = new Map<string, Tag>();
    for (const deal of deals) {
      for (const tag of deal.contact?.tags ?? []) tags.set(tag.id, tag);
    }
    return [...tags.values()].sort((left, right) =>
      left.name.localeCompare(right.name, 'pt-BR')
    );
  }, [deals]);
  const matchingDeals = useMemo(
    () =>
      filterBoardDealsByTags(
        searchBoardDeals(searchIndex, deferredQuery),
        selectedTagIds
      ),
    [searchIndex, deferredQuery, selectedTagIds]
  );
  const filtersActive = Boolean(
    deferredQuery.trim() || selectedTagIds.length > 0
  );

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const updateEdges = () => {
      const next = {
        left: board.scrollLeft > 1,
        right: board.scrollLeft + board.clientWidth < board.scrollWidth - 1,
      };
      setScrollEdges((current) =>
        current.left === next.left && current.right === next.right
          ? current
          : next
      );
    };
    updateEdges();
    board.addEventListener('scroll', updateEdges, { passive: true });
    const observer = new ResizeObserver(updateEdges);
    observer.observe(board);
    return () => {
      board.removeEventListener('scroll', updateEdges);
      observer.disconnect();
    };
  }, [sortedStages]);

  function scrollBoard(direction: -1 | 1) {
    const board = boardRef.current;
    if (!board) return;
    board.scrollBy({
      left: direction * board.clientWidth * 0.8,
      behavior: 'smooth',
    });
  }

  function showStage(stageId: string) {
    const board = boardRef.current;
    const column =
      board?.children[sortedStages.findIndex((stage) => stage.id === stageId)];
    if (!board || !column) return;
    // Scroll only the board; scrollIntoView would also move the whole page.
    board.scrollTo({
      left:
        board.scrollLeft +
        column.getBoundingClientRect().left -
        board.getBoundingClientRect().left,
      behavior: 'smooth',
    });
  }

  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const stage of sortedStages) map.set(stage.id, []);
    for (const deal of matchingDeals) {
      const bucket = map.get(deal.stage_id);
      if (bucket) bucket.push(deal);
    }
    return map;
  }, [sortedStages, matchingDeals]);
  const stageTotals = useMemo(() => {
    const totals = new Map<string, { count: number; value: number }>();
    for (const deal of deals) {
      const total = totals.get(deal.stage_id) ?? { count: 0, value: 0 };
      total.count += 1;
      total.value += Number(deal.value || 0);
      totals.set(deal.stage_id, total);
    }
    return totals;
  }, [deals]);

  const movingDeal = deals.find((deal) => deal.id === moveRequest?.dealId);
  const fromStage = sortedStages.find(
    (stage) => stage.id === moveRequest?.fromStageId
  );
  const targetStage = sortedStages.find((stage) => stage.id === targetStageId);
  const activeDeal = deals.find((deal) => deal.id === activeDealId);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor)
  );

  function requestMove(deal: Deal, destination = '') {
    if (!canSendMessages) return;
    setMoveRequest({ dealId: deal.id, fromStageId: deal.stage_id });
    setTargetStageId(destination);
    setMoveNote('');
    setMoveError('');
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveDealId(null);
    if (!canSendMessages || !over || moveRequest) return;
    const deal = deals.find((item) => item.id === String(active.id));
    const destination = sortedStages.find(
      (stage) => stage.id === String(over.id)
    );
    if (deal && destination && deal.stage_id !== destination.id)
      requestMove(deal, destination.id);
  }

  async function confirmMove() {
    if (moveLock.current || !moveRequest || !canSendMessages) return;
    if (
      !movingDeal ||
      movingDeal.stage_id !== moveRequest.fromStageId ||
      !fromStage
    ) {
      setMoveError(
        'Este negócio foi atualizado. Feche esta janela e confira a etapa atual antes de transferir.'
      );
      return;
    }
    if (!targetStage || targetStage.id === movingDeal.stage_id) return;
    moveLock.current = true;
    setMoving(true);
    setMoveError('');
    try {
      await onDealMoved(
        movingDeal.id,
        targetStage.id,
        moveNote.trim() || undefined
      );
      setMoveRequest(null);
    } catch (error) {
      setMoveError(
        error instanceof Error
          ? error.message
          : 'Não foi possível transferir. Tente novamente.'
      );
    } finally {
      moveLock.current = false;
      setMoving(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          aria-label="Buscar negócios no funil"
          placeholder="Buscar por negócio, nome, telefone, empresa ou etiqueta"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="max-w-lg"
        />
        <DropdownMenu>
          <DropdownMenuTrigger className="border-border bg-card text-foreground hover:bg-muted inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm transition-colors">
            <Tags className="size-4" />
            Etiquetas
            {selectedTagIds.length > 0 ? (
              <span className="bg-primary text-primary-foreground rounded-full px-1.5 py-0.5 text-[10px] font-semibold">
                {selectedTagIds.length}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Visualizar por etiqueta</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {availableTags.length === 0 ? (
                <DropdownMenuItem disabled>
                  Nenhuma etiqueta neste funil
                </DropdownMenuItem>
              ) : (
                availableTags.map((tag) => (
                  <DropdownMenuCheckboxItem
                    key={tag.id}
                    checked={selectedTagIds.includes(tag.id)}
                    onCheckedChange={(checked) =>
                      setSelectedTagIds((current) =>
                        checked
                          ? [...new Set([...current, tag.id])]
                          : current.filter((id) => id !== tag.id)
                      )
                    }
                  >
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: tag.color }}
                    />
                    <span className="truncate">{tag.name}</span>
                  </DropdownMenuCheckboxItem>
                ))
              )}
            </DropdownMenuGroup>
            {selectedTagIds.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setSelectedTagIds([])}>
                  Limpar etiquetas
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {(query || selectedTagIds.length > 0) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('');
              setSelectedTagIds([]);
            }}
          >
            Limpar filtros
          </Button>
        )}
        <p role="status" className="text-muted-foreground text-xs">
          {filtersActive
            ? `${matchingDeals.length} de ${deals.length} negócios encontrados. `
            : ''}
          Até {DEALS_PER_COLUMN} cards por coluna inicialmente. Totais
          consideram todo o funil.
        </p>
      </div>
      {sortedStages.length > 1 && (
        <nav
          aria-label="Navegar pelas etapas do funil"
          className="flex min-w-0 flex-wrap items-center justify-between gap-2"
        >
          <p className="text-muted-foreground text-xs">
            {sortedStages.length} etapas · Use as setas ou escolha uma etapa
            para visualizá-la.
          </p>
          <div className="flex max-w-full min-w-0 items-center gap-2">
            <select
              aria-label="Ir para etapa do funil"
              className="border-border bg-card text-foreground h-9 max-w-[min(60vw,16rem)] min-w-0 rounded-md border px-2 text-sm"
              value=""
              onChange={(event) => showStage(event.target.value)}
            >
              <option value="" disabled>
                Ir para etapa…
              </option>
              {sortedStages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.name} ({stageTotals.get(stage.id)?.count ?? 0})
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Ver etapas anteriores"
              disabled={!scrollEdges.left}
              onClick={() => scrollBoard(-1)}
            >
              <ChevronLeft aria-hidden className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Ver próximas etapas"
              disabled={!scrollEdges.right}
              onClick={() => scrollBoard(1)}
            >
              <ChevronRight aria-hidden className="size-4" />
            </Button>
          </div>
        </nav>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        onDragStart={({ active }) => setActiveDealId(String(active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDealId(null)}
      >
        {/* snap-x + snap-mandatory on mobile so swipes land the next
          stage cleanly at the viewport edge instead of mid-column.
          Disabled on lg+ where snapping would interfere with the
          natural layout. The board can still overflow horizontally on
          lg+ once a pipeline has many stages (columns keep a 260px
          min-width), so a thin scrollbar stays visible on desktop. */}
        <div
          ref={boardRef}
          tabIndex={0}
          aria-label="Quadro de etapas do funil"
          className="pipeline-scroll nova:gap-4 nova:py-2 flex w-full max-w-full min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none lg:overflow-x-scroll"
        >
          {sortedStages.map((stage) => {
            const stageDeals = dealsByStage.get(stage.id) ?? [];
            const total = stageTotals.get(stage.id) ?? { count: 0, value: 0 };
            return (
              <StageColumn
                key={`${stage.id}:${deferredQuery}:${selectedTagIds.join(',')}`}
                stage={stage}
                deals={stageDeals}
                totalValue={total.value}
                totalCount={total.count}
                filtered={filtersActive}
                currency={defaultCurrency}
                showFinancials={canEditSettings}
                onAddDeal={onAddDeal}
                onEditDeal={onEditDeal}
                onMoveDeal={requestMove}
                canMove={canSendMessages}
                dragDisabled={moveRequest !== null}
              />
            );
          })}
        </div>
        <DragOverlay dropAnimation={null}>
          {activeDeal ? (
            <div data-drag-preview className="opacity-90">
              <DealCard
                deal={activeDeal}
                stage={
                  sortedStages.find((s) => s.id === activeDeal.stage_id) ?? null
                }
                onEdit={() => {}}
                isOverlay
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <style jsx>{`
        .pipeline-scroll {
          scroll-behavior: smooth;
        }
        /* On touch devices the peek/snap layout already signals there's
           more to swipe, so the scrollbar is hidden for a clean look.
           On desktop (mouse) the board can overflow with many stages
           and there is no peek hint, so keep a thin, themed scrollbar
           visible to make the overflow discoverable and usable. */
        @media (hover: none), (pointer: coarse) {
          .pipeline-scroll::-webkit-scrollbar {
            height: 0;
            display: none;
          }
          .pipeline-scroll {
            scrollbar-width: none;
          }
        }
        @media (hover: hover) and (pointer: fine) {
          .pipeline-scroll {
            scrollbar-width: thin;
            scrollbar-color: var(--border) transparent;
          }
          .pipeline-scroll::-webkit-scrollbar {
            height: 8px;
          }
          .pipeline-scroll::-webkit-scrollbar-track {
            background: transparent;
          }
          .pipeline-scroll::-webkit-scrollbar-thumb {
            background-color: var(--border);
            border-radius: 9999px;
          }
          .pipeline-scroll::-webkit-scrollbar-thumb:hover {
            background-color: var(--muted-foreground);
          }
        }
      `}</style>
      <Dialog
        open={moveRequest !== null}
        onOpenChange={(open) => {
          if (!open && !moving) setMoveRequest(null);
        }}
      >
        <DialogContent showCloseButton={!moving}>
          <DialogHeader>
            <DialogTitle>Mover negócio de etapa</DialogTitle>
            <DialogDescription>
              Escolha a etapa de destino para{' '}
              {movingDeal?.title ?? 'este negócio'} e confirme a transferência.
            </DialogDescription>
          </DialogHeader>
          <p className="text-muted-foreground text-sm">
            Etapa atual:{' '}
            <strong className="text-foreground">
              {fromStage?.name ?? 'Indisponível'}
            </strong>
          </p>
          <label className="grid gap-2 text-sm">
            Etapa de destino
            <select
              aria-label="Etapa de destino"
              className="border-border bg-background text-foreground h-10 w-full min-w-0 rounded-md border px-2"
              value={targetStageId}
              disabled={moving}
              onChange={(event) => setTargetStageId(event.target.value)}
            >
              <option value="" disabled>
                Escolha uma etapa
              </option>
              {sortedStages.map((stage) => (
                <option
                  key={stage.id}
                  value={stage.id}
                  disabled={stage.id === moveRequest?.fromStageId}
                >
                  {stage.name}
                </option>
              ))}
            </select>
          </label>
          {targetStage && (
            <p className="text-sm">
              De <strong>{fromStage?.name}</strong> para{' '}
              <strong>{targetStage.name}</strong>.
            </p>
          )}
          <label className="grid gap-2 text-sm">
            Observação (opcional)
            <Textarea
              aria-label="Observação (opcional)"
              value={moveNote}
              disabled={moving}
              maxLength={2000}
              rows={3}
              placeholder="Ex.: Conversei por telefone; vai avaliar com a equipe."
              onChange={(event) => setMoveNote(event.target.value)}
            />
            <span className="text-muted-foreground text-xs">
              Nota interna no histórico do lead. Não será enviada ao cliente.
            </span>
          </label>
          {moveError && (
            <p role="alert" className="text-destructive text-sm">
              {moveError}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={moving}
              onClick={() => setMoveRequest(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={
                moving ||
                !canSendMessages ||
                !movingDeal ||
                !targetStage ||
                targetStage.id === movingDeal.stage_id
              }
              onClick={confirmMove}
            >
              {moving ? 'Transferindo…' : 'Confirmar transferência'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function StageColumn({
  stage,
  deals,
  totalValue,
  totalCount,
  filtered,
  currency,
  showFinancials,
  onAddDeal,
  onEditDeal,
  onMoveDeal,
  canMove,
  dragDisabled,
}: {
  stage: PipelineStage;
  deals: Deal[];
  totalValue: number;
  totalCount: number;
  filtered: boolean;
  currency: string;
  showFinancials: boolean;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onMoveDeal: (deal: Deal, destination?: string) => void;
  canMove: boolean;
  dragDisabled: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    disabled: dragDisabled,
  });
  const [visibleCount, setVisibleCount] = useState(DEALS_PER_COLUMN);
  const { visible, remaining } = stagePage(deals, visibleCount);

  return (
    <div
      ref={setNodeRef}
      role="region"
      aria-label={`Etapa ${stage.name}`}
      className={`${glass.pane} ${isOver ? 'outline-primary outline-2 outline-dashed' : ''} flex w-[85vw] max-w-[320px] min-w-[260px] shrink-0 snap-start flex-col rounded-2xl border p-4 lg:min-w-0 lg:basis-[clamp(15rem,calc((100%_-_5rem)/6),18.75rem)] lg:snap-none`}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: stage.color }}
        />
        <h3 className="text-foreground flex-1 truncate text-sm font-semibold">
          {stage.name}
        </h3>
        <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">
          {filtered ? `${deals.length} / ${totalCount}` : totalCount}
        </span>
      </div>
      <p className="text-muted-foreground text-xs">
        {showFinancials ? formatCurrency(totalValue, currency) : '—'}
      </p>

      <div className="mt-3 flex max-h-[60vh] min-h-32 flex-1 flex-col gap-2 overflow-y-auto rounded-lg p-1">
        {deals.length === 0 ? (
          <div className="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-lg border-2 border-dashed py-10 text-xs">
            {filtered
              ? 'Nenhum resultado nesta etapa'
              : 'Nenhum negócio nesta etapa'}
          </div>
        ) : (
          visible.map((deal) => (
            <MovableDealCard
              key={deal.id}
              deal={deal}
              stage={stage}
              onEdit={onEditDeal}
              onMove={onMoveDeal}
              canMove={canMove}
              disabled={dragDisabled}
            />
          ))
        )}
      </div>

      <p className="text-muted-foreground mt-2 text-xs">
        Exibindo {visible.length} de {deals.length}
      </p>
      {remaining > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Mostrar mais negócios em ${stage.name}`}
          onClick={() => setVisibleCount((count) => count + DEALS_PER_COLUMN)}
          className="mt-2"
        >
          Mostrar mais {Math.min(DEALS_PER_COLUMN, remaining)} ({remaining}{' '}
          restantes)
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onAddDeal(stage.id)}
        className="border-border text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground mt-3 w-full justify-start border border-dashed bg-transparent"
      >
        <Plus className="mr-1 h-3 w-3" />
        Adicionar negócio
      </Button>
    </div>
  );
}

const boardCollisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

function MovableDealCard({
  deal,
  stage,
  onEdit,
  onMove,
  canMove,
  disabled,
}: {
  deal: Deal;
  stage: PipelineStage;
  onEdit: (deal: Deal) => void;
  onMove: (deal: Deal) => void;
  canMove: boolean;
  disabled: boolean;
}) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, isDragging } =
    useDraggable({ id: deal.id, disabled: !canMove || disabled });
  return (
    <div
      ref={setNodeRef}
      data-deal-id={deal.id}
      className="shrink-0 space-y-1"
      style={{ opacity: isDragging ? 0.35 : 1 }}
      onMouseDown={
        canMove
          ? (event) => {
              if (!(event.target as HTMLElement).closest('[data-no-card-drag]'))
                listeners?.onMouseDown?.(event);
            }
          : undefined
      }
    >
      <DealCard deal={deal} stage={stage} onEdit={onEdit} />
      {canMove && (
        <div className="flex items-center gap-1" data-no-card-drag>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            ref={setActivatorNodeRef}
            {...attributes}
            aria-label={`Arrastar ${deal.title}`}
            title="Arraste pela alça para mudar de etapa"
            disabled={disabled}
            className="text-muted-foreground size-11 shrink-0 cursor-grab active:cursor-grabbing"
            style={{ touchAction: 'none' }}
            onMouseDown={(event) => listeners?.onMouseDown?.(event)}
            onTouchStart={(event) => listeners?.onTouchStart?.(event)}
            onKeyDown={(event) => listeners?.onKeyDown?.(event)}
            onClick={(event) => event.stopPropagation()}
          >
            <GripVertical aria-hidden className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Mover etapa de ${deal.title}`}
            disabled={disabled}
            className="text-muted-foreground h-11 min-w-0 flex-1 justify-start"
            onClick={() => onMove(deal)}
          >
            <ArrowRightLeft aria-hidden className="mr-1 size-3.5" />
            Mover etapa
          </Button>
        </div>
      )}
    </div>
  );
}
