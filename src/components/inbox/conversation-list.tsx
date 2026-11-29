'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from '@/lib/inbox/conversations';
import { cn } from '@/lib/utils';
import { useConversationBadges } from '@/hooks/use-conversation-badges';
import { findQueueStage, humanAttendanceReason, type QueueStage } from '@/lib/inbox/conversation-badges';
import { conversationListPreview } from '@/lib/inbox/mirror-message-presentation';
import type { Conversation, ConversationStatus, Tag } from '@/types';
import { Search, ChevronDown, GitBranch, Smartphone, UserRound, X } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';

interface ConversationListProps {
  activeConversationId: string | null;
  initialConversationId?: string | null;
  designPilot?: boolean;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
}

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: 'bg-primary',
  pending: 'bg-amber-500',
  closed: 'bg-muted-foreground',
};

type InboxFilter = ConversationStatus | 'all' | 'unread';

interface InboxChannel {
  id: string;
  display_name: string | null;
  provider_phone: string | null;
}

const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = [
  { label: 'Todas', value: 'all' },
  { label: 'Nao lidas', value: 'unread' },
  { label: 'Abertas', value: 'open' },
  { label: 'Pendentes', value: 'pending' },
  { label: 'Fechadas', value: 'closed' },
];

const formatQueueCount = new Intl.NumberFormat('pt-BR').format;

function QueueFilterCount({ count }: { count: number }) {
  return (
    <span className="bg-muted/70 min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] leading-4 tabular-nums">
      {formatQueueCount(count)}
    </span>
  );
}

export function ConversationList({
  activeConversationId,
  initialConversationId,
  designPilot = false,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
}: ConversationListProps) {
  const badges = useConversationBadges();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [stageFilter, setStageFilter] = useState('all');
  const [humanOnly, setHumanOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null
  );
  const [availableChannels, setAvailableChannels] = useState<InboxChannel[]>(
    []
  );

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from('conversations')
        .select(CONVERSATION_SELECT)
        .order('last_message_at', { ascending: false });

      if (cancelled) return;

      if (error) {
        // Supabase errors have non-enumerable properties — log fields explicitly
        console.error('Failed to fetch conversations:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoadFailed(true);
        setLoading(false);
        return;
      }

      const rows = data ?? [];
      // A direct link can point to a thread past the API's list limit.
      if (initialConversationId && !rows.some((row) => row.id === initialConversationId)) {
        const { data: linked } = await supabase.from('conversations')
          .select(CONVERSATION_SELECT).eq('id', initialConversationId).maybeSingle();
        if (cancelled) return;
        if (linked) rows.push(linked);
      }
      onConversationsLoadedRef.current(normalizeConversations(rows));
      setLoadFailed(false);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus — catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [initialConversationId, resyncToken, retry]);

  // Tag definitions for the filter picker — loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from('tags').select('*').order('name');
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load every configured WhatsApp connection, including channels that have
  // not received their first conversation yet. Relying only on conversation
  // rows would make those fresh channels impossible to select in the inbox.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from('whatsapp_config')
        .select('id, display_name, provider_phone')
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true });

      if (cancelled) return;

      if (error) {
        console.error('Failed to fetch WhatsApp channels:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        return;
      }

      setAvailableChannels((data ?? []) as InboxChannel[]);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Company options are derived from the loaded conversations — there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const channels = useMemo(() => {
    const byId = new Map<string, string>();

    for (const channel of availableChannels) {
      byId.set(
        channel.id,
        channel.display_name || channel.provider_phone || 'WhatsApp'
      );
    }

    for (const conversation of conversations) {
      const channel = conversation.whatsapp_config;
      if (channel?.id) {
        byId.set(
          channel.id,
          channel.display_name || channel.provider_phone || 'WhatsApp'
        );
      }
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [availableChannels, conversations]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const stages = badges?.stages;
  const stagesAvailable = Boolean(badges?.deals && stages);
  const activeStageFilter = stagesAvailable ? stageFilter : 'all';
  const stageLabel = activeStageFilter === 'none'
    ? 'Sem oportunidade'
    : stages?.get(activeStageFilter)?.name;
  const stageGroups = useMemo(() => {
    const groups = new Map<string, QueueStage[]>();
    for (const stage of stages?.values() ?? []) {
      const pipeline = stage.pipeline ?? 'Funil';
      const group = groups.get(pipeline);
      if (group) group.push(stage);
      else groups.set(pipeline, [stage]);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
      .map(([pipeline, group]) => [
        pipeline,
        group.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      ] as const);
  }, [stages]);
  const showHumanFilter = Boolean(
    badges && (badges.agents.general || [...badges.agents.eventChannels.values()].some(Boolean))
  );
  const activeHumanFilter = showHumanFilter && humanOnly;

  const queueEntries = useMemo(() => {
    let result = conversations;

    if (filter === 'unread') {
      result = result.filter((c) => c.unread_count > 0);
    } else if (filter !== 'all') {
      result = result.filter((c) => c.status === filter);
    }

    if (selectedChannelId) {
      result = result.filter(
        (conversation) => conversation.whatsapp_config_id === selectedChannelId
      );
    }

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? '';
        const phone = c.contact?.phone?.toLowerCase() ?? '';
        const lastMsg = c.last_message_text?.toLowerCase() ?? '';
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return result.map((conversation) => {
      const stage = badges?.deals && badges.stages
        ? findQueueStage(conversation, badges.deals, badges.stages)
        : undefined;
      const humanReason = badges
        ? humanAttendanceReason(conversation, badges.agents, badges.now)
        : null;
      return { conversation, stage, humanReason };
    });
  }, [
    conversations,
    filter,
    search,
    selectedTagIds,
    selectedCompany,
    selectedChannelId,
    badges,
  ]);

  const { filtered, stageCounts, allStagesCount, noOpportunityCount, humanCount } = useMemo(() => {
    const filtered: typeof queueEntries = [];
    const stageCounts = new Map<string, number>();
    let allStagesCount = 0;
    let noOpportunityCount = 0;
    let humanCount = 0;

    for (const entry of queueEntries) {
      const { stage, humanReason } = entry;
      const matchesStage = activeStageFilter === 'all' ||
        (activeStageFilter === 'none' ? stage === null : stage?.id === activeStageFilter);
      const matchesHuman = !activeHumanFilter || Boolean(humanReason);

      if (matchesStage && humanReason) humanCount++;
      if (!matchesHuman) continue;

      allStagesCount++;
      if (stage) stageCounts.set(stage.id, (stageCounts.get(stage.id) ?? 0) + 1);
      if (stage === null) noOpportunityCount++;
      if (matchesStage) filtered.push(entry);
    }

    return { filtered, stageCounts, allStagesCount, noOpportunityCount, humanCount };
  }, [queueEntries, activeStageFilter, activeHumanFilter]);
  const showFilterCounts = !loading && !loadFailed;

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setFilter('all');
    setSelectedChannelId(null);
    setSelectedTagIds([]);
    setSelectedCompany(null);
    setStageFilter('all');
    setHumanOnly(false);
  }, []);

  const hasActiveFilters =
    filter !== 'all' || selectedChannelId !== null || selectedTagIds.length > 0 ||
    selectedCompany !== null || activeStageFilter !== 'all' || activeHumanFilter;

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className={cn(
      'border-border bg-card flex h-full w-full flex-col border-r',
      designPilot ? 'domina-conversation-list min-w-0' : 'nova:border-border/60 nova:bg-card/72 nova:backdrop-blur-xl nova:lg:w-[22rem] lg:w-80'
    )}>
      {/* Search + Filter */}
      <div className="inbox-queue-header border-border space-y-2 border-b p-3">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold tracking-tight">Fila de atendimento</h2>
          {!loading && <span className="inbox-count">{filtered.length} {filtered.length === 1 ? 'conversa' : 'conversas'}</span>}</div>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={handleSearchChange}
            aria-label="Buscar conversas"
            placeholder="Buscar por nome ou telefone"
            className="border-border bg-muted text-foreground placeholder-muted-foreground focus:border-primary/50 pl-9 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs">
              {activeFilter?.label ?? 'Todas'}
              <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(
                    'text-sm',
                    filter === opt.value
                      ? 'text-primary'
                      : 'text-popover-foreground'
                  )}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {channels.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  'hover:bg-muted inline-flex h-7 max-w-44 items-center justify-center gap-1 rounded-md px-2 text-xs',
                  selectedChannelId
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Smartphone className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {channels.find((channel) => channel.id === selectedChannelId)
                    ?.name || 'Todos os WhatsApps'}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-64 w-60">
                <DropdownMenuItem onClick={() => setSelectedChannelId(null)}>
                  Todos os WhatsApps
                </DropdownMenuItem>
                {channels.map((channel) => (
                  <DropdownMenuItem
                    key={channel.id}
                    onClick={() => setSelectedChannelId(channel.id)}
                    className={
                      selectedChannelId === channel.id ? 'text-primary' : ''
                    }
                  >
                    <Smartphone className="mr-2 h-3.5 w-3.5" />
                    <span className="truncate">{channel.name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  'hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs',
                  selectedTagIds.length > 0
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Etiquetas
                {selectedTagIds.length > 0 && (
                  <span className="bg-primary text-primary-foreground flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover max-h-64 w-56"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-popover-foreground text-sm"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  'hover:bg-muted inline-flex h-7 max-w-40 items-center justify-center gap-1 rounded-md px-2 text-xs',
                  selectedCompany
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span className="truncate">{selectedCompany ?? 'Empresa'}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover max-h-64 w-56"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(
                    'text-sm',
                    selectedCompany === null
                      ? 'text-primary'
                      : 'text-popover-foreground'
                  )}
                >
                  Todas as empresas
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(
                      'text-sm',
                      selectedCompany === co
                        ? 'text-primary'
                        : 'text-popover-foreground'
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={!stagesAvailable}
              aria-label={stageLabel ? `Etapa do funil: ${stageLabel}` : 'Etapa do funil'}
              className={cn(
                'hover:bg-muted inline-flex h-7 max-w-44 items-center gap-1 rounded-md px-2 text-xs disabled:opacity-50',
                activeStageFilter !== 'all' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <GitBranch className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{stageLabel ?? 'Etapa do funil'}</span>
              <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
              <DropdownMenuRadioGroup value={activeStageFilter} onValueChange={setStageFilter}>
                <DropdownMenuRadioItem value="all" label="Todas as etapas" className="justify-between" closeOnClick>
                  <span>Todas as etapas</span>
                  {showFilterCounts && <QueueFilterCount count={allStagesCount} />}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="none" label="Sem oportunidade" className="justify-between" closeOnClick>
                  <span>Sem oportunidade</span>
                  {showFilterCounts && <QueueFilterCount count={noOpportunityCount} />}
                </DropdownMenuRadioItem>
                {stageGroups.map(([pipeline, group]) => (
                  <DropdownMenuGroup key={pipeline}>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>{pipeline}</DropdownMenuLabel>
                    {group.map((stage) => (
                      <DropdownMenuRadioItem key={stage.id} value={stage.id} label={stage.name} className="justify-between" closeOnClick>
                        <span className="min-w-0 break-words">{stage.name}</span>
                        {showFilterCounts && <QueueFilterCount count={stageCounts.get(stage.id) ?? 0} />}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuGroup>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          {showHumanFilter && (
            <button
              type="button"
              aria-pressed={activeHumanFilter}
              onClick={() => setHumanOnly(!activeHumanFilter)}
              className={cn(
                'hover:bg-muted focus-visible:ring-ring inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs focus-visible:ring-2 focus-visible:outline-none',
                activeHumanFilter ? 'bg-primary/10 text-primary font-semibold' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <UserRound className="size-3 shrink-0" aria-hidden="true" />
              Atendimento humano
              {showFilterCounts && <QueueFilterCount count={humanCount} />}
            </button>
          )}
        </div>

        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="bg-muted text-foreground hover:bg-muted/70 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: tag?.color ?? 'var(--muted-foreground)',
                    }}
                  />
                  <span className="max-w-24 truncate">
                    {tag?.name ?? 'Etiqueta'}
                  </span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                onClick={() => setSelectedCompany(null)}
                className="bg-muted text-foreground hover:bg-muted/70 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearFilters}
              className="text-muted-foreground hover:text-foreground px-1 text-[11px]"
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
          </div>
        ) : loadFailed && filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p role="alert">Não foi possível carregar as conversas.</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => {
              setLoading(true);
              setRetry(previous => previous + 1);
            }}>Tentar novamente</Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-muted-foreground text-sm">
              Nenhuma conversa encontrada
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {filtered.map(({ conversation, stage, humanReason }) => (
              <ConversationItem
                key={conversation.id}
                conversation={conversation}
                isActive={conversation.id === activeConversationId}
                onSelect={handleSelect}
                stage={stage}
                humanReason={humanReason}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  stage: QueueStage | null | undefined;
  humanReason: string | null;
}

function ConversationItem({
  conversation,
  isActive,
  onSelect,
  stage,
  humanReason,
}: ConversationItemProps) {
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || 'Desconhecido';
  const initials = displayName.charAt(0).toUpperCase();

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);

  const timeAgo = conversation.last_message_at
    ? formatDistanceToNow(new Date(conversation.last_message_at), {
        addSuffix: false,
        locale: ptBR,
      })
    : '';

  return (
    <button
      onClick={handleClick}
      aria-pressed={isActive}
      className={cn(
        'domina-conversation-item hover:bg-muted/50 nova:mx-2 nova:my-1 nova:w-[calc(100%-1rem)] nova:rounded-xl nova:border nova:border-transparent nova:px-3 nova:hover:-translate-y-px nova:hover:border-border/70 nova:hover:bg-card nova:hover:shadow-md flex w-full items-start gap-3 px-3 py-3 text-left transition-colors',
        isActive &&
          'border-primary bg-muted/70 nova:border-primary/25 nova:bg-primary/8 nova:shadow-[0_14px_34px_-26px_var(--primary)] border-l-2'
      )}
    >
      {/* Avatar */}
      <div className="bg-muted text-foreground nova:ring-2 nova:ring-background nova:shadow-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-medium">
        {contact?.avatar_url ? (
          <img
            src={contact.avatar_url}
            alt={displayName}
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          initials
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-foreground block truncate text-sm font-medium">
              {displayName}
            </span>
            {conversation.whatsapp_config?.display_name && (
              <span className="text-primary/80 mt-0.5 flex items-center gap-1 truncate text-[10px]">
                <Smartphone className="h-2.5 w-2.5 shrink-0" />
                {conversation.whatsapp_config.display_name}
              </span>
            )}
          </div>
          <span className="text-muted-foreground shrink-0 text-[10px]">
            {timeAgo}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className="text-muted-foreground truncate text-xs">
            {conversationListPreview(conversation.last_message_text)}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {conversation.unread_count > 0 && (
              <span className="bg-primary text-primary-foreground flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold">
                {conversation.unread_count}
              </span>
            )}
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                STATUS_COLORS[conversation.status]
              )}
              title={conversation.status}
            />
          </div>
        </div>
        {(stage !== undefined || humanReason) && (
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1">
            {stage !== undefined && (
              <span
                className="border-border/80 bg-background/65 text-foreground inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] leading-tight font-medium"
                title={stage ? [stage.pipeline, stage.name].filter(Boolean).join(' · ') : undefined}
              >
                {stage?.color && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(stage.color) && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />}
                <span className="truncate">{stage?.name ?? 'Sem oportunidade'}</span>
              </span>
            )}
            {humanReason && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/30 bg-amber-100/80 px-1.5 py-0.5 text-[10px] leading-tight font-medium text-amber-950 dark:bg-amber-950/60 dark:text-amber-100"
                title={humanReason}
              >
                <UserRound aria-hidden="true" className="size-2.5" />
                Atendimento humano
              </span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
