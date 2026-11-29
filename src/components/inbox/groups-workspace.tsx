'use client';
import { chatMediaViewUrl } from '@/lib/storage/chat-media';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  FileText,
  Link2,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Search,
  Send,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import {
  deleteAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
  uploadAccountMedia,
} from '@/lib/storage/upload-media';
import { CHAT_MEDIA_BUCKET } from '@/components/inbox/message-composer';
import type {
  Contact,
  Deal,
  WhatsAppGroup,
  WhatsAppGroupMessage,
} from '@/types';

type LinkTarget = { id: string; label: string };

function formatTime(value?: string | null) {
  if (!value) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatSize(value?: number | null) {
  if (!value) return '';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function GroupsWorkspace() {
  const { canSendMessages } = useAuth();
  const [groups, setGroups] = useState<WhatsAppGroup[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [messages, setMessages] = useState<WhatsAppGroupMessage[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [text, setText] = useState('');
  const [linkingMessage, setLinkingMessage] =
    useState<WhatsAppGroupMessage | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);

  const loadGroups = useCallback(async () => {
    const { data, error } = await createClient()
      .from('whatsapp_groups')
      .select('*')
      .order('is_enabled', { ascending: false })
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('subject');
    if (error) {
      console.error('Failed to load WhatsApp groups:', error);
      toast.error('Não foi possível carregar os grupos.');
      return;
    }
    const rows = (data || []) as WhatsAppGroup[];
    setGroups(rows);
    setActiveGroupId((current) =>
      current && rows.some((group) => group.id === current)
        ? current
        : rows.find((group) => group.is_enabled)?.id || rows[0]?.id || null
    );
  }, []);

  const loadMessages = useCallback(async (groupId: string) => {
    const { data, error } = await createClient()
      .from('whatsapp_group_messages')
      .select(
        '*, links:whatsapp_group_document_links(*, contact:contacts(id, name, phone), deal:deals(id, title))'
      )
      .eq('group_id', groupId)
      .order('created_at', { ascending: true });
    if (error) {
      console.error('Failed to load group messages:', error);
      return;
    }
    setMessages((data || []) as WhatsAppGroupMessage[]);
  }, []);

  useEffect(() => {
    void loadGroups().finally(() => setLoading(false));
    const supabase = createClient();
    const channel = supabase
      .channel('domina-whatsapp-groups')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'whatsapp_groups' },
        () => void loadGroups()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'whatsapp_group_messages' },
        () => {
          void loadGroups();
          setActiveGroupId((current) => {
            if (current) void loadMessages(current);
            return current;
          });
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadGroups, loadMessages]);

  useEffect(() => {
    if (!activeGroupId) {
      setMessages([]);
      return;
    }
    void loadMessages(activeGroupId);
    void fetch(`/api/whatsapp/groups/${activeGroupId}/read`, {
      method: 'POST',
    });
  }, [activeGroupId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const activeGroup =
    groups.find((group) => group.id === activeGroupId) || null;
  const filteredGroups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR');
    if (!query) return groups;
    return groups.filter((group) =>
      `${group.subject} ${group.description || ''}`
        .toLocaleLowerCase('pt-BR')
        .includes(query)
    );
  }, [groups, search]);

  const toggleGroup = async (group: WhatsAppGroup) => {
    const response = await fetch(`/api/whatsapp/groups/${group.id}/enabled`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !group.is_enabled }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(payload.error || 'Não foi possível alterar o grupo.');
      return;
    }
    setGroups((current) =>
      current.map((item) =>
        item.id === group.id ? (payload.group as WhatsAppGroup) : item
      )
    );
    toast.success(
      group.is_enabled
        ? 'Grupo ocultado do DOMINA.'
        : 'Grupo ativado. As novas mensagens aparecerão aqui.'
    );
  };

  const sendMessage = async () => {
    const content = text.trim();
    if (!activeGroup?.is_enabled || !content || sending) return;
    setSending(true);
    try {
      const response = await fetch('/api/whatsapp/groups/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          group_id: activeGroup.id,
          content_text: content,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Falha ao enviar.');
      setMessages((current) =>
        current.some((item) => item.id === payload.message.id)
          ? current
          : [...current, payload.message as WhatsAppGroupMessage]
      );
      setText('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Falha ao enviar.');
    } finally {
      setSending(false);
    }
  };

  const sendMedia = async (
    kind: 'image' | 'document',
    file: File | undefined
  ) => {
    if (!activeGroup?.is_enabled || !file || uploading) return;
    if (file.size > MEDIA_MAX_BYTES_BY_KIND[kind]) {
      toast.error(
        `O arquivo excede o limite de ${Math.round(MEDIA_MAX_BYTES_BY_KIND[kind] / 1024 / 1024)} MB.`
      );
      return;
    }
    setUploading(true);
    let uploadedPath: string | null = null;
    try {
      const uploaded = await uploadAccountMedia(CHAT_MEDIA_BUCKET, file);
      uploadedPath = uploaded.path;
      const response = await fetch('/api/whatsapp/groups/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          group_id: activeGroup.id,
          content_type: kind,
          content_text: kind === 'document' ? file.name : null,
          media_url: uploaded.publicUrl,
          media_mime_type: file.type,
          media_filename: file.name,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error || 'Falha ao enviar arquivo.');
      setMessages((current) => [
        ...current,
        payload.message as WhatsAppGroupMessage,
      ]);
      uploadedPath = null;
    } catch (error) {
      if (uploadedPath)
        void deleteAccountMedia(CHAT_MEDIA_BUCKET, uploadedPath).catch(
          () => {}
        );
      toast.error(
        error instanceof Error ? error.message : 'Falha ao enviar arquivo.'
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden">
      <aside
        className={cn(
          'bg-card w-full shrink-0 flex-col border-r lg:flex lg:w-80',
          mobileThreadOpen ? 'hidden' : 'flex'
        )}
      >
        <div className="space-y-3 border-b p-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <UsersRound className="text-primary h-4 w-4" />
              Grupos do WhatsApp
            </h2>
            <p className="text-muted-foreground mt-1 text-xs">
              Ative somente os grupos usados na operação.
            </p>
          </div>
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar grupos..."
              className="pl-9"
            />
          </div>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          {loading ? (
            <div className="text-muted-foreground p-6 text-center text-sm">
              Carregando grupos...
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="text-muted-foreground p-6 text-center text-sm">
              Nenhum grupo descoberto. Mantenha o WhatsApp conectado para
              sincronizar.
            </div>
          ) : (
            filteredGroups.map((group) => (
              <button
                key={group.id}
                onClick={() => {
                  setActiveGroupId(group.id);
                  setMobileThreadOpen(true);
                }}
                className={cn(
                  'hover:bg-muted/60 flex w-full items-start gap-3 border-b px-3 py-3 text-left',
                  activeGroupId === group.id &&
                    'bg-primary/8 border-l-primary border-l-2'
                )}
              >
                <div className="bg-muted flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
                  <UsersRound className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {group.subject}
                    </span>
                    {group.is_enabled && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    )}
                  </div>
                  <p className="text-muted-foreground mt-0.5 truncate text-xs">
                    {group.is_enabled
                      ? group.last_message_text ||
                        `${group.participant_count} participantes`
                      : 'Disponível para ativação'}
                  </p>
                </div>
                {group.unread_count > 0 && (
                  <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[10px] font-bold">
                    {group.unread_count}
                  </span>
                )}
              </button>
            ))
          )}
        </ScrollArea>
      </aside>

      <main
        className={cn(
          'bg-background/40 min-w-0 flex-1 flex-col lg:flex',
          mobileThreadOpen ? 'flex' : 'hidden'
        )}
      >
        {!activeGroup ? (
          <EmptyGroups />
        ) : !activeGroup.is_enabled ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="bg-card max-w-md rounded-2xl border p-6 text-center shadow-sm">
              <Button
                variant="ghost"
                size="sm"
                className="mb-3 lg:hidden"
                onClick={() => setMobileThreadOpen(false)}
              >
                <ArrowLeft className="mr-1 h-4 w-4" /> Voltar
              </Button>
              <UsersRound className="text-primary mx-auto h-10 w-10" />
              <h3 className="mt-3 font-semibold">{activeGroup.subject}</h3>
              <p className="text-muted-foreground mt-2 text-sm">
                Ao ativar, o DOMINA começa a guardar as novas mensagens,
                documentos e áudios deste grupo.
              </p>
              <Button
                className="mt-5"
                disabled={!canSendMessages}
                onClick={() => void toggleGroup(activeGroup)}
              >
                Ativar grupo no DOMINA
              </Button>
            </div>
          </div>
        ) : (
          <>
            <header className="bg-card flex items-center justify-between border-b px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  className="lg:hidden"
                  onClick={() => setMobileThreadOpen(false)}
                  aria-label="Voltar para grupos"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
                <div className="min-w-0">
                  <h3 className="font-semibold">{activeGroup.subject}</h3>
                  <p className="text-muted-foreground text-xs">
                    {activeGroup.participant_count} participantes · resposta
                    somente manual
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void toggleGroup(activeGroup)}
              >
                Ocultar grupo
              </Button>
            </header>
            <div className="border-b border-emerald-500/20 bg-emerald-500/8 px-4 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                IA, automações, criação de leads e negócios estão bloqueadas
                neste grupo.
              </span>
            </div>
            <ScrollArea className="min-h-0 flex-1 p-4">
              <div className="mx-auto flex max-w-3xl flex-col gap-3">
                {messages.length === 0 && (
                  <p className="text-muted-foreground py-10 text-center text-sm">
                    O grupo está ativo. As próximas mensagens aparecerão aqui.
                  </p>
                )}
                {messages.map((message) => (
                  <GroupMessageBubble
                    key={message.id}
                    message={message}
                    onLink={() => setLinkingMessage(message)}
                  />
                ))}
                <div ref={bottomRef} />
              </div>
            </ScrollArea>
            <div className="bg-card border-t p-3">
              <div className="mx-auto flex max-w-3xl gap-2">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    void sendMedia('image', event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <input
                  ref={documentInputRef}
                  type="file"
                  accept="application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain"
                  className="hidden"
                  onChange={(event) => {
                    void sendMedia('document', event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!canSendMessages || uploading}
                  onClick={() => imageInputRef.current?.click()}
                  aria-label="Enviar imagem ao grupo"
                  title="Enviar imagem"
                >
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImageIcon className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!canSendMessages || uploading}
                  onClick={() => documentInputRef.current?.click()}
                  aria-label="Enviar documento ao grupo"
                  title="Enviar documento"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendMessage();
                    }
                  }}
                  disabled={!canSendMessages || sending}
                  placeholder={`Responder manualmente em ${activeGroup.subject}`}
                />
                <Button
                  size="icon"
                  disabled={!canSendMessages || !text.trim() || sending}
                  onClick={() => void sendMessage()}
                  aria-label="Enviar mensagem ao grupo"
                >
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </main>

      {linkingMessage && (
        <DocumentLinkDialog
          message={linkingMessage}
          onClose={() => setLinkingMessage(null)}
          onLinked={() => {
            if (activeGroupId) void loadMessages(activeGroupId);
          }}
        />
      )}
    </div>
  );
}

function EmptyGroups() {
  return (
    <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <UsersRound className="h-10 w-10 opacity-50" />
      <p className="text-sm">Selecione um grupo para visualizar.</p>
    </div>
  );
}

function GroupMessageBubble({
  message,
  onLink,
}: {
  message: WhatsAppGroupMessage;
  onLink: () => void;
}) {
  const outgoing = message.sender_type === 'agent';
  const groupMediaPath = message.media_storage_path
    ? `/api/whatsapp/groups/media/${message.id}`
    : null;
  const mediaUrl = chatMediaViewUrl(groupMediaPath ?? message.media_url);
  const downloadUrl = groupMediaPath
    ? chatMediaViewUrl(`${groupMediaPath}?download=1`)
    : mediaUrl;
  const canLink =
    message.content_type === 'document' || message.content_type === 'audio';
  const links = message.links || [];
  return (
    <div className={cn('flex', outgoing ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[82%] rounded-2xl px-3 py-2 shadow-sm',
          outgoing
            ? 'bg-primary text-primary-foreground rounded-br-md'
            : 'bg-card text-foreground rounded-bl-md border'
        )}
      >
        {!outgoing && (
          <p className="text-primary mb-1 text-xs font-semibold">
            {message.sender_name || message.sender_phone || 'Participante'}
          </p>
        )}
        {message.content_type === 'audio' && message.media_storage_path && (
          <div className="min-w-64">
            <div className="mb-1 flex items-center gap-2 text-xs opacity-80">
              <Mic className="h-3.5 w-3.5" /> Áudio
            </div>
            <audio
              controls
              preload="metadata"
              src={mediaUrl}
              className="h-10 w-full max-w-72"
            />
          </div>
        )}
        {message.content_type === 'image' && mediaUrl && (
          <Image
            src={mediaUrl}
            alt={message.content_text || 'Imagem enviada no grupo'}
            width={720}
            height={480}
            sizes="(max-width: 768px) 82vw, 720px"
            unoptimized
            className="max-h-72 max-w-full rounded-lg object-contain"
          />
        )}
        {message.content_type === 'document' && (
          <div className="bg-background/15 flex min-w-56 items-center gap-2 rounded-lg p-2">
            <FileText className="h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {message.media_filename || message.content_text || 'Documento'}
              </p>
              <p className="text-[10px] opacity-70">
                {formatSize(message.media_size_bytes)}
              </p>
            </div>
          </div>
        )}
        {message.content_text && message.content_type !== 'document' && (
          <p className="text-sm break-words whitespace-pre-wrap">
            {message.content_text}
          </p>
        )}
        {canLink && mediaUrl && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1 text-xs font-medium underline-offset-2 hover:underline"
            >
              <Download className="h-3.5 w-3.5" /> Baixar
            </a>
            <button
              onClick={onLink}
              className="inline-flex items-center gap-1 text-xs font-medium underline-offset-2 hover:underline"
            >
              <Link2 className="h-3.5 w-3.5" /> Relacionar
            </button>
          </div>
        )}
        {links.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {links.map((link) => (
              <span
                key={link.id}
                className="bg-background/20 rounded-full px-2 py-0.5 text-[10px]"
              >
                {link.contact
                  ? `Cliente: ${link.contact.name || link.contact.phone}`
                  : `Negócio: ${link.deal?.title || 'vinculado'}`}
              </span>
            ))}
          </div>
        )}
        <div className="mt-1 flex justify-end gap-1 text-[10px] opacity-65">
          <span>{formatTime(message.created_at)}</span>
          {outgoing && (
            <span>
              {message.status === 'failed'
                ? 'Falhou'
                : message.status === 'sending'
                  ? 'Enviando'
                  : 'Enviada'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function DocumentLinkDialog({
  message,
  onClose,
  onLinked,
}: {
  message: WhatsAppGroupMessage;
  onClose: () => void;
  onLinked: () => void;
}) {
  const [targetType, setTargetType] = useState<'contact' | 'deal'>('contact');
  const [targetId, setTargetId] = useState('');
  const [contacts, setContacts] = useState<LinkTarget[]>([]);
  const [deals, setDeals] = useState<LinkTarget[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    void Promise.all([
      supabase
        .from('contacts')
        .select('id, name, phone')
        .order('name')
        .limit(500),
      supabase
        .from('deals')
        .select('id, title')
        .eq('status', 'open')
        .order('updated_at', { ascending: false })
        .limit(500),
    ]).then(([contactResult, dealResult]) => {
      setContacts(
        (
          (contactResult.data || []) as Pick<Contact, 'id' | 'name' | 'phone'>[]
        ).map((item) => ({
          id: item.id,
          label: item.name || item.phone || 'Cliente sem nome',
        }))
      );
      setDeals(
        ((dealResult.data || []) as Pick<Deal, 'id' | 'title'>[]).map(
          (item) => ({
            id: item.id,
            label: item.title,
          })
        )
      );
    });
  }, []);

  const targets = targetType === 'contact' ? contacts : deals;
  const save = async () => {
    if (!targetId || saving) return;
    setSaving(true);
    try {
      const response = await fetch('/api/whatsapp/groups/documents/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message_id: message.id,
          target_type: targetType,
          target_id: targetId,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error || 'Falha ao relacionar.');
      toast.success('Arquivo relacionado com sucesso.');
      onLinked();
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao relacionar.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-document-link-title"
        className="bg-card w-full max-w-md rounded-2xl border p-5 shadow-xl"
      >
        <h3 id="group-document-link-title" className="font-semibold">
          Relacionar arquivo
        </h3>
        <p className="text-muted-foreground mt-1 truncate text-sm">
          {message.media_filename ||
            (message.content_type === 'audio'
              ? 'Áudio do WhatsApp'
              : 'Documento')}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button
            variant={targetType === 'contact' ? 'default' : 'outline'}
            onClick={() => {
              setTargetType('contact');
              setTargetId('');
            }}
          >
            Cliente
          </Button>
          <Button
            variant={targetType === 'deal' ? 'default' : 'outline'}
            onClick={() => {
              setTargetType('deal');
              setTargetId('');
            }}
          >
            Negócio
          </Button>
        </div>
        <label className="text-muted-foreground mt-3 block text-xs font-medium">
          {targetType === 'contact' ? 'Cliente' : 'Negócio'}
          <select
            value={targetId}
            onChange={(event) => setTargetId(event.target.value)}
            className="border-input bg-background mt-1 h-10 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Selecione...</option>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.label}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!targetId || saving} onClick={() => void save()}>
            Relacionar
          </Button>
        </div>
      </div>
    </div>
  );
}
