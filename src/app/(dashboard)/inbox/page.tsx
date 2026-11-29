'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  CONVERSATION_SELECT,
  normalizeConversation,
} from '@/lib/inbox/conversations';
import type {
  Conversation,
  Message,
  Contact,
  ConversationStatus,
} from '@/types';
import { useRealtime } from '@/hooks/use-realtime';
import { ConversationList } from '@/components/inbox/conversation-list';
import { MessageThread } from '@/components/inbox/message-thread';
import { Lead360Dialog } from '@/components/contacts/contact-detail-view';
import { GroupsWorkspace } from '@/components/inbox/groups-workspace';
import { MessageSquare, UsersRound, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { OFFICIAL_DESIGN } from '@/lib/ui/official-design';
import { mirrorTrafficOverridesStaleStatus } from '@/lib/whatsapp/connection-activity';
import { UUID } from '@/lib/auth/company-context';

export default function InboxPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { account, accountId } = useAuth();
  const designPilot = OFFICIAL_DESIGN;
  /**
   * `?c=<id>` deep-link support. Used when landing here from the
   * dashboard's recent-conversations list so the right thread opens
   * automatically instead of showing the empty center panel.
   */
  const deepLinkConvId = searchParams.get('c');
  const [initialConversationId] = useState(() =>
    deepLinkConvId && UUID.test(deepLinkConvId) ? deepLinkConvId : null
  );
  const inboxView =
    searchParams.get('view') === 'groups' ? 'groups' : 'conversations';

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] =
    useState<Conversation | null>(null);
  const [activeContact, setActiveContact] = useState<Contact | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [whatsappConnected, setWhatsappConnected] = useState<boolean | null>(
    null
  );
  const [whatsappMirrorMode, setWhatsappMirrorMode] = useState(false);
  const whatsappMirrorReadOnly =
    whatsappMirrorMode && account?.mirror_send_enabled !== true;
  /**
   * Bumped whenever we want children (ConversationList, MessageThread)
   * to refetch from the DB — used as a safety net against missed
   * realtime events. Bumped on WS reconnect and on tab visibility →
   * visible. The initial mount fetches don't depend on this; they fire
   * once on conversationId-change as usual.
   */
  const [resyncToken, setResyncToken] = useState(0);

  const [lead360Open, setLead360Open] = useState(false);
  const openLead360 = useCallback(() => setLead360Open(true), []);

  // Fire the deep-link auto-select exactly once per URL — subsequent
  // list refreshes (realtime, manual refetch) must not snap the user
  // back to the deep-linked conversation if they've already clicked
  // elsewhere.
  const autoSelectedForDeepLinkRef = useRef<string | null>(null);

  // Tracks conversations whose hydrate fetch is currently in flight. The
  // conv-INSERT and the first-message-INSERT events both call into
  // hydrateConversation; the dedupe here keeps it at one refetch per
  // new conversation even when both events arrive within milliseconds.
  const hydratingConvIdsRef = useRef<Set<string>>(new Set());

  /**
   * Synchronous mirror of the conversation ids currently in `conversations`
   * state. Event handlers need to know "do we already have this conv?"
   * without waiting for a setState updater to run — updaters fire during
   * reconciliation, *after* the synchronous handler code returns, so a
   * `let foundInList = false; setState(p => { foundInList = ...; return ... })`
   * flag reads as `false` in the same tick (this exact bug shipped in #105
   * and caused #106: every incoming message and every status flip fired a
   * redundant DB hydrate, swamping the supabase client and starving the
   * realtime channel). The ref is kept in sync via the effect below.
   */
  const knownConvIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const next = new Set<string>();
    for (const c of conversations) next.add(c.id);
    knownConvIdsRef.current = next;
  }, [conversations]);

  // Pull the conversation row with its `contact` joined and merge it
  // into state. Needed because Supabase Realtime payloads only carry the
  // row's own columns — a brand-new conversation arrives without a
  // contact, which surfaced as "Unknown" names, empty avatars, and
  // (when the conv-INSERT event was delayed past the message-INSERT)
  // conversations stuck on "No messages yet" until the user reloaded.
  // Also self-heals if a realtime event was missed: callers can invoke
  // this whenever they reference a conversation id they don't recognise.
  const hydrateConversation = useCallback(async (convId: string) => {
    if (hydratingConvIdsRef.current.has(convId)) return;
    hydratingConvIdsRef.current.add(convId);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('conversations')
        .select(CONVERSATION_SELECT)
        .eq('id', convId)
        .maybeSingle();
      if (error) {
        // Supabase errors have non-enumerable properties — log fields
        // explicitly so the console message isn't just `{}`.
        console.error('Failed to hydrate conversation:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        return;
      }
      if (!data) return;
      const fetched = normalizeConversation(data);
      setConversations((prev) => {
        const existing = prev.find((c) => c.id === fetched.id);
        if (existing) {
          // Already in state — keep its fields (a realtime UPDATE may
          // have landed while the fetch was in flight and patched
          // last_message_text / unread_count to fresher values than
          // the row we just read). Only backfill `contact`, which the
          // realtime payloads never carry.
          return prev.map((c) =>
            c.id === fetched.id
              ? { ...c, contact: c.contact ?? fetched.contact }
              : c
          );
        }
        return [fetched, ...prev];
      });
    } finally {
      hydratingConvIdsRef.current.delete(convId);
    }
  }, []);

  // Refresh connection state while the inbox is open. A message can remain
  // visible after the Mirror disconnects, and QR pairing can finish without
  // this page being reloaded.
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const checkConnection = async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('whatsapp_config')
        .select('id, status, provider, provider_mode, provider_status, provider_desired_state, provider_updated_at, provider_worker_heartbeat_at')
        .eq('account_id', accountId);
      if (cancelled || error) return;
      const now = Date.now();
      let connected = false;
      for (const connection of data ?? []) {
        const mirror =
          connection.provider === 'baileys' ||
          connection.provider_mode === 'mirror';
        if (!mirror && connection.status === 'connected') {
          connected = true;
          break;
        }
        if (!mirror) continue;

        const heartbeat = connection.provider_worker_heartbeat_at
          ? Date.parse(connection.provider_worker_heartbeat_at)
          : NaN;
        const workerFresh =
          Number.isFinite(heartbeat) &&
          heartbeat <= now &&
          now - heartbeat < 120_000;
        if (
          connection.status === 'connected' &&
          connection.provider_status === 'connected' &&
          workerFresh
        ) {
          connected = true;
          break;
        }

        // A QR timeout can leave the persisted status at `error` even after
        // the same Mirror channel resumes exchanging messages. Only override
        // the older status when the worker is alive and this channel has newer
        // traffic; a subsequent disconnect will supersede that evidence.
        if (
          !workerFresh ||
          connection.provider_desired_state !== 'connected' ||
          !connection.provider_updated_at
        ) continue;
        const { data: activity, error: activityError } = await supabase
          .from('conversations')
          .select('last_message_at')
          .eq('whatsapp_config_id', connection.id)
          .gt('last_message_at', connection.provider_updated_at)
          .order('last_message_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (
          !activityError &&
          mirrorTrafficOverridesStaleStatus(
            connection,
            activity?.last_message_at ?? null,
            now,
          )
        ) {
          connected = true;
          break;
        }
      }
      if (cancelled) return;
      setWhatsappConnected(connected);
      setWhatsappMirrorMode(
        Boolean(
          data?.some(
            (connection) =>
              connection.provider === 'baileys' ||
              connection.provider_mode === 'mirror'
          )
        )
      );
    };

    void checkConnection();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkConnection();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkConnection();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accountId]);

  // Handle realtime message events
  const handleMessageEvent = useCallback(
    (event: { eventType: string; new: Message; old: Partial<Message> }) => {
      const newMsg = event.new;
      const shouldIncrementUnread = newMsg.sender_type === 'customer';

      if (event.eventType === 'INSERT') {
        // Add to messages if it belongs to active conversation
        if (
          activeConversation &&
          newMsg.conversation_id === activeConversation.id
        ) {
          setMessages((prev) => {
            // Avoid duplicates
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            // Replace optimistic message if it exists
            const withoutOptimistic = prev.filter(
              (m) => !m.id.startsWith('temp-')
            );
            return [...withoutOptimistic, newMsg];
          });
        }

        // Update conversation list preview. We need to know *synchronously*
        // whether the conv is already in state to decide between patching
        // the preview and triggering a hydrate — see the comment on
        // knownConvIdsRef for why a closure flag inside the updater would
        // always read false here.
        if (knownConvIdsRef.current.has(newMsg.conversation_id)) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === newMsg.conversation_id
                ? {
                    ...c,
                    last_message_text: newMsg.content_text ?? '',
                    last_message_at: newMsg.created_at,
                    unread_count:
                      activeConversation?.id === newMsg.conversation_id
                        ? 0
                        : shouldIncrementUnread
                          ? c.unread_count + 1
                          : c.unread_count,
                  }
                : c
            )
          );
        } else {
          // First time we're seeing this conv: the conv-INSERT event
          // hasn't landed yet, or was missed. Hydrate from the DB so
          // the row surfaces with its `contact` joined; the conv-UPDATE
          // event the webhook emits right after the message INSERT will
          // converge state when it arrives.
          hydrateConversation(newMsg.conversation_id);
        }
      }

      if (event.eventType === 'UPDATE') {
        // Update message status
        setMessages((prev) =>
          prev.map((m) => (m.id === newMsg.id ? { ...m, ...newMsg } : m))
        );
      }
    },
    [activeConversation, hydrateConversation]
  );

  // Handle realtime conversation events
  const handleConversationEvent = useCallback(
    (event: {
      eventType: string;
      new: Conversation;
      old: Partial<Conversation>;
    }) => {
      const conv = event.new;

      if (event.eventType === 'INSERT') {
        // Prepend immediately for snappy UX so the new conv shows in the
        // list right away, then hydrate to fill in the `contact` join
        // (realtime payloads never include joins). Skip both if we
        // already have the row — that shouldn't happen normally, but
        // out-of-order delivery would have us prepending a duplicate.
        if (!knownConvIdsRef.current.has(conv.id)) {
          setConversations((prev) => {
            if (prev.some((c) => c.id === conv.id)) return prev;
            return [conv, ...prev];
          });
          hydrateConversation(conv.id);
        }
      }

      if (event.eventType === 'UPDATE') {
        if (knownConvIdsRef.current.has(conv.id)) {
          // If this UPDATE is for the conv the user is currently viewing,
          // suppress the incoming unread_count — the user is reading it
          // RIGHT NOW, so any positive value would just flicker the badge
          // back on for the ~100ms it takes for the reset effect's server
          // UPDATE to round-trip. Non-active convs take the value as-is.
          const isActive = activeConversation?.id === conv.id;
          setConversations((prev) =>
            prev.map((c) =>
              c.id === conv.id
                ? {
                    ...c,
                    ...conv,
                    unread_count: isActive ? 0 : conv.unread_count,
                  }
                : c
            )
          );
        } else {
          // UPDATE arrived before the INSERT (or after a missed INSERT)
          // — fetch the row so it surfaces with its contact joined. The
          // patch contained in `conv` will already be reflected in what
          // the hydrate fetch returns.
          hydrateConversation(conv.id);
        }

        // Update active conversation if it changed
        if (activeConversation && conv.id === activeConversation.id) {
          setActiveConversation((prev) => (prev ? { ...prev, ...conv } : prev));
        }
      }
    },
    [activeConversation, hydrateConversation]
  );

  // Subscribe to realtime. The `isConnected` flag below feeds the
  // reconnect resync: realtime is best-effort and events sent while the
  // WS was disconnected (laptop sleep, network blip, background-tab
  // throttle) are simply lost. We need a way to catch up.
  const { isConnected } = useRealtime({
    channelName: 'inbox-realtime',
    onMessageEvent: handleMessageEvent,
    onConversationEvent: handleConversationEvent,
    enabled: true,
  });

  /**
   * Bump `resyncToken` whenever the realtime channel transitions from
   * disconnected → connected *after* the initial connect. The initial
   * connect is covered by the children's on-mount fetches; only later
   * reconnects need a manual refetch to fill the gap.
   *
   * Tracked via a `was-connected` ref rather than a count so that React
   * strict-mode's dev-only effect double-fire doesn't read as a
   * reconnect.
   */
  const wasConnectedRef = useRef(false);
  const initialConnectDoneRef = useRef(false);
  useEffect(() => {
    if (isConnected && !wasConnectedRef.current) {
      // false → true transition
      if (initialConnectDoneRef.current) {
        setResyncToken((n) => n + 1);
      } else {
        initialConnectDoneRef.current = true;
      }
    }
    wasConnectedRef.current = isConnected;
  }, [isConnected]);

  /**
   * Refetch when the tab regains focus. Background tabs may have their
   * WS throttled by the browser even without a full disconnect, so a
   * visibilitychange → visible is a reliable signal that we may have
   * missed events. Cheap to fire; the children dedupe on their own.
   */
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setResyncToken((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Realtime is best-effort: a websocket can appear subscribed while a
  // particular database event never reaches this tab. Poll only the newest
  // conversation timestamp (one small row) while the inbox is visible; a
  // change triggers the existing list/thread resync. This avoids repeatedly
  // downloading the entire inbox when nothing happened.
  useEffect(() => {
    if (!accountId || inboxView !== 'conversations') return;
    const supabase = createClient();
    let lastSeen: string | null = null;
    let polling = false;
    let cancelled = false;

    const checkForChanges = async () => {
      if (document.visibilityState !== 'visible' || polling) return;
      polling = true;
      try {
        const { data, error } = await supabase
          .from('conversations')
          .select('updated_at')
          .eq('account_id', accountId)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (cancelled || error || !data?.updated_at) return;
        if (lastSeen !== null && data.updated_at > lastSeen) {
          setResyncToken((n) => n + 1);
        }
        lastSeen = data.updated_at;
      } finally {
        polling = false;
      }
    };

    void checkForChanges();
    const timer = window.setInterval(() => void checkForChanges(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [accountId, inboxView]);

  /**
   * Manual refresh trigger for the thread-header refresh button.
   * Bumps the same resyncToken the reconnect / visibility paths use,
   * so it goes through the existing dedupe & refetch plumbing — no
   * separate code path to keep in sync.
   */
  const handleManualRefresh = useCallback(() => {
    setResyncToken((n) => n + 1);
  }, []);

  const handleConversationsLoaded = useCallback(
    (loaded: Conversation[]) => {
      setConversations(loaded);
      const activeMatch = loaded.find((c) => c.id === activeConversation?.id);
      if (activeMatch?.contact) {
        // Contact joins are absent from Realtime payloads. Keep the header
        // and sidebar current when a background resync learns a new name.
        setActiveContact(activeMatch.contact);
        setActiveConversation((prev) =>
          prev ? { ...prev, contact: activeMatch.contact } : prev
        );
      }
      // Resolve a pending deep-link here rather than in an effect — this
      // is an event handler, so the setState calls below are allowed by
      // react-hooks/set-state-in-effect. Runs once per ?c=<id> URL value
      // via the ref, so realtime refreshes of the list can't snap the
      // user back to the deep-linked thread after they've navigated.
      if (
        deepLinkConvId &&
        autoSelectedForDeepLinkRef.current !== deepLinkConvId &&
        loaded.length > 0
      ) {
        autoSelectedForDeepLinkRef.current = deepLinkConvId;
        // If the deep-linked conversation is already the active one
        // (e.g. because the user clicked it in the list and we
        // router.replace()'d the URL, which made the ConversationList
        // refetch and land us back here), do NOT re-apply it. Doing so
        // would setMessages([]) on a thread whose messages have
        // already been loaded by MessageThread — and because
        // conversationId didn't change, MessageThread wouldn't
        // refetch. The thread would read "No messages yet" until a
        // full page reload rehydrated state from scratch.
        if (activeConversation?.id === deepLinkConvId) return;
        const match = loaded.find((c) => c.id === deepLinkConvId);
        if (match) {
          setActiveConversation(match);
          setActiveContact(match.contact ?? null);
          setMessages([]);
          // Mirror the optimistic unread reset that handleSelectConversation
          // does — the user just deep-linked into this conv, treat that the
          // same as a click. Leaves activeConversation.unread_count alone so
          // the MessageThread reset effect still fires the server UPDATE.
          if (match.unread_count > 0) {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === match.id ? { ...c, unread_count: 0 } : c
              )
            );
          }
        }
      }
    },
    [deepLinkConvId, activeConversation?.id]
  );

  const handleSelectConversation = useCallback(
    (conv: Conversation) => {
      // Re-clicking the already-active conversation would clear the
      // messages array, but the fetch effect in MessageThread only re-runs
      // when conversationId changes — so messages would stay empty until
      // the user navigated away and back. Bail out early instead.
      if (activeConversation?.id === conv.id) return;
      setLead360Open(false);
      setActiveConversation(conv);
      setActiveContact(conv.contact ?? null);
      setMessages([]);
      // Optimistically clear the unread badge for this conv. The
      // server-side reset is fired by the unread-reset effect inside
      // MessageThread (which reads activeConversation.unread_count, not
      // the list copy — so we deliberately leave that intact below to
      // keep the effect firing), and the realtime UPDATE that comes
      // back will sync to 0 again as a no-op. Zeroing the list copy
      // here means the user sees the badge disappear the instant they
      // click instead of waiting for the round-trip — and it persists
      // even if the realtime UPDATE is dropped.
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id && c.unread_count > 0 ? { ...c, unread_count: 0 } : c
        )
      );
      // Record the selection on the deep-link ref BEFORE we change the
      // URL. The router.replace below flips `deepLinkConvId`, which can
      // in turn cause ConversationList to refetch and eventually call
      // handleConversationsLoaded again. Without this line, the ref
      // still points at the previous value, the auto-select block
      // sees `ref !== deepLinkConvId`, fires a second time, and
      // clobbers the messages MessageThread just fetched.
      autoSelectedForDeepLinkRef.current = conv.id;
      // Reflect the selection in the URL so a refresh lands the user
      // back in the same thread, and so copy-paste links work. Use
      // replace() to avoid polluting browser history with every click.
      router.replace(`/inbox?c=${conv.id}`, { scroll: false });
    },
    [activeConversation?.id, router]
  );

  // Mobile "back" — deselect the conversation so the list pane comes
  // back. Also clears the ?c= param so a refresh lands on the list
  // instead of re-opening the thread the user just backed out of.
  const handleCloseConversation = useCallback(() => {
    setLead360Open(false);
    setActiveConversation(null);
    setActiveContact(null);
    setMessages([]);
    // Clearing the ref lets the deep-link auto-selector fire again if
    // the user later visits /inbox?c=<same-id> — desirable UX.
    autoSelectedForDeepLinkRef.current = null;
    router.replace('/inbox', { scroll: false });
  }, [router]);

  const handleMessagesLoaded = useCallback((loaded: Message[]) => {
    setMessages((prev) => {
      // A Realtime INSERT may arrive after the fetch starts but before it
      // finishes. Keep that newer bubble instead of replacing it with a
      // stale query result during a polling-triggered resync.
      const byId = new Map(prev.map((message) => [message.id, message]));
      for (const message of loaded) byId.set(message.id, message);
      return [...byId.values()].sort(
        (a, b) =>
          a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
      );
    });
  }, []);

  const handleNewMessage = useCallback((msg: Message) => {
    setMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
  }, []);

  const handleUpdateMessage = useCallback(
    (id: string, updates: Partial<Message>) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? { ...m, ...updates } : m))
      );
    },
    []
  );

  const handleStatusChange = useCallback(
    (conversationId: string, status: ConversationStatus) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, status } : c))
      );
      if (activeConversation?.id === conversationId) {
        setActiveConversation((prev) => (prev ? { ...prev, status } : prev));
      }
    },
    [activeConversation]
  );

  const handleAssignChange = useCallback(
    (conversationId: string, assignedAgentId: string | null) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? { ...c, assigned_agent_id: assignedAgentId ?? undefined }
            : c
        )
      );
      if (activeConversation?.id === conversationId) {
        setActiveConversation((prev) =>
          prev
            ? { ...prev, assigned_agent_id: assignedAgentId ?? undefined }
            : prev
        );
      }
    },
    [activeConversation]
  );

  // On mobile (<lg) we show a SINGLE pane — either the list or the
  // thread — rather than cramming both side-by-side. Selecting a
  // conversation slides the thread in; the thread's back button pops
  // it back to the list. On lg+ both panes render side-by-side as
  // before, unchanged.
  const hasActiveConv = !!activeConversation;

  return (
    <div className={cn(
      designPilot
        ? 'domina-inbox flex h-full min-h-0 flex-col overflow-hidden bg-card'
        : 'nova:-m-2 nova:h-[calc(100vh-5.5rem)] nova:rounded-[1.4rem] nova:border nova:border-border/70 nova:bg-card/65 nova:shadow-[var(--nova-shadow-lg)] nova:backdrop-blur-xl sm:nova:-m-3 -m-4 flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden sm:-m-6'
    )}>
      {/* WhatsApp connection banner — in the flex column, not absolute,
          so it pushes the panels down instead of overlapping them. */}
      {whatsappConnected === false && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2">
          <WifiOff className="h-4 w-4 text-amber-400" />
          <p className="text-xs text-amber-400">
            O WhatsApp não está conectado agora. As mensagens anteriores continuam
            visíveis; confira a conexão em Configurações.
          </p>
        </div>
      )}
      {whatsappConnected && whatsappMirrorReadOnly && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-blue-500/20 bg-blue-500/10 px-4 py-2">
          <WifiOff className="h-4 w-4 text-blue-400" />
          <p className="text-xs text-blue-400">
            Modo espelhamento ativo: envio pelo CRM desativado. Use o contato,
            notas, tags e funil normalmente.
          </p>
        </div>
      )}

      <div className="inbox-masthead flex shrink-0 items-center justify-between gap-2">
        <div><p className="lead-eyebrow">Atendimento</p><h1 className="text-xl font-semibold tracking-tight">Central de conversas</h1></div>
        <nav aria-label="Tipo de atendimento" className="flex items-center gap-1">
        <button
          onClick={() => router.replace('/inbox')}
          className={cn(
            'inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
            inboxView === 'conversations'
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          <MessageSquare className="h-4 w-4" /> Conversas
        </button>
        {whatsappMirrorMode && (
          <button
            onClick={() => router.replace('/inbox?view=groups')}
            className={cn(
              'inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
              inboxView === 'groups'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <UsersRound className="h-4 w-4" /> Grupos
          </button>
        )}
        </nav>
      </div>

      {inboxView === 'groups' ? (
        <GroupsWorkspace />
      ) : (
        <div className="inbox-workspace flex min-h-0 flex-1 overflow-hidden">
          {/* Left panel: Conversation list.
            Hidden on mobile when a conversation is selected so the
            thread can occupy the full width. Always visible on lg+. */}
          <div
            className={cn(
              'h-full',
              designPilot ? 'min-w-0 flex-1 md:w-[min(32%,23rem)] md:flex-none' : 'flex-1 lg:flex-none',
              hasActiveConv
                ? designPilot ? 'hidden md:flex' : 'hidden lg:flex'
                : 'flex'
            )}
          >
            <ConversationList
              designPilot={designPilot}
              activeConversationId={activeConversation?.id ?? null}
              initialConversationId={initialConversationId}
              onSelect={handleSelectConversation}
              conversations={conversations}
              onConversationsLoaded={handleConversationsLoaded}
              resyncToken={resyncToken}
            />
          </div>

          {/* Center panel: Message thread.
            Hidden on mobile when no conversation is selected so the
            list can occupy the full width. Always visible on lg+
            (shows its own empty-state if no thread is picked yet).

            `min-w-0` is load-bearing: without it, a single wide piece
            of content inside the thread (long quote preview, very
            long URL in a message body) forces the flex child past
            its share and pushes the contact-sidebar panel off-screen
            on the right. Issue #165. */}
          <div
            className={cn(
              'h-full min-w-0 flex-1',
              hasActiveConv
                ? 'flex'
                : designPilot ? 'hidden md:flex' : 'hidden lg:flex'
            )}
          >
            <MessageThread
              designPilot={designPilot}
              conversation={activeConversation}
              contact={activeContact}
              messages={messages}
              onMessagesLoaded={handleMessagesLoaded}
              onNewMessage={handleNewMessage}
              onUpdateMessage={handleUpdateMessage}
              onStatusChange={handleStatusChange}
              onAssignChange={handleAssignChange}
              onBack={handleCloseConversation}
              resyncToken={resyncToken}
              onRefresh={handleManualRefresh}
              contactPanelOpen={lead360Open}
              onToggleContactPanel={openLead360}
              mirrorReadOnly={whatsappMirrorReadOnly}
              mirrorMode={whatsappMirrorMode}
            />
          </div>

        </div>
      )}
      {activeConversation && <Lead360Dialog open={lead360Open} onOpenChange={setLead360Open}
        contactId={activeConversation.contact_id} conversationId={activeConversation.id}
        disableSend={whatsappMirrorReadOnly} onUpdated={handleManualRefresh} />}
    </div>
  );
}
