'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Smartphone,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  formatBrlFromCents,
  WHATSAPP_EXTRA_MONTHLY_CENTS,
} from '@/lib/billing/whatsapp-addons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type ProviderStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'error';

type MirrorConnection = {
  id: string;
  display_name: string;
  is_primary: boolean;
  default_pipeline_id: string | null;
  auto_create_deals: boolean;
  send_read_receipts: boolean;
  configured: boolean;
  provider_status: ProviderStatus;
  qr_code: string | null;
  phone: string | null;
  last_error: string | null;
  worker_online: boolean;
};

type Pipeline = { id: string; name: string };

type ConnectionsResponse = {
  connections: MirrorConnection[];
  used_connections: number;
  max_connections: number;
  pipelines: Pipeline[];
  error?: string;
};

function statusLabel(status: ProviderStatus) {
  if (status === 'connected') return 'Conectado';
  if (status === 'qr_pending') return 'Aguardando leitura';
  if (status === 'connecting') return 'Conectando';
  if (status === 'error') return 'Atenção';
  return 'Desconectado';
}

function statusClasses(status: ProviderStatus) {
  if (status === 'connected')
    return 'border-emerald-300 bg-emerald-50 text-emerald-700';
  if (status === 'connecting' || status === 'qr_pending') {
    return 'border-amber-300 bg-amber-50 text-amber-700';
  }
  if (status === 'error') return 'border-red-300 bg-red-50 text-red-700';
  return 'border-border bg-muted text-muted-foreground';
}

export function MirrorChannelsManager({ singleChannel = false }: { singleChannel?: boolean } = {}) {
  const [data, setData] = useState<ConnectionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pipelineId, setPipelineId] = useState('none');
  const [autoCreateDeals, setAutoCreateDeals] = useState(true);
  const [sendReadReceipts, setSendReadReceipts] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrConnection, setQrConnection] = useState<MirrorConnection | null>(
    null
  );

  const load = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const response = await fetch('/api/whatsapp/connections', {
        cache: 'no-store',
      });
      const payload = (await response.json()) as ConnectionsResponse;
      if (!response.ok)
        throw new Error(payload.error || 'Falha ao carregar canais.');
      setData(payload);
      return payload;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao carregar canais.'
      );
      return null;
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const pipelinesById = useMemo(
    () =>
      new Map(
        (data?.pipelines || []).map((pipeline) => [pipeline.id, pipeline])
      ),
    [data?.pipelines]
  );

  const canAdd =
    Boolean(data) && data!.used_connections < data!.max_connections;

  function openCreate() {
    setEditingId(null);
    setName(singleChannel ? 'WhatsApp' : `WhatsApp ${(data?.connections.length || 0) + 1}`);
    setPipelineId(data?.pipelines.length === 1 ? data.pipelines[0].id : 'none');
    setAutoCreateDeals(true);
    setSendReadReceipts(false);
    setFormOpen(true);
  }

  function openEdit(connection: MirrorConnection) {
    setEditingId(connection.id);
    setName(connection.display_name);
    setPipelineId(connection.default_pipeline_id || 'none');
    setAutoCreateDeals(connection.auto_create_deals);
    setSendReadReceipts(connection.send_read_receipts);
    setFormOpen(true);
  }

  const readStatus = useCallback(async (connectionId: string) => {
    const response = await fetch(
      `/api/whatsapp/mirror/status?connection_id=${encodeURIComponent(connectionId)}`,
      { cache: 'no-store' }
    );
    const payload = (await response.json()) as MirrorConnection & {
      error?: string;
    };
    if (!response.ok)
      throw new Error(payload.error || 'Falha ao consultar conexão.');
    return { ...payload, id: connectionId } as MirrorConnection;
  }, []);

  useEffect(() => {
    if (!qrOpen || !qrConnection?.id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const status = await readStatus(qrConnection.id);
        if (cancelled) return;
        setQrConnection((previous) =>
          previous ? { ...previous, ...status } : status
        );
        if (status.provider_status === 'connected') {
          await load();
          return;
        }
        if (status.provider_status === 'error') return;
        timer = setTimeout(poll, 2000);
      } catch (error) {
        if (!cancelled) {
          toast.error(
            error instanceof Error
              ? error.message
              : 'Falha ao consultar conexão.'
          );
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [load, qrConnection?.id, qrOpen, readStatus]);

  async function connect(connection: MirrorConnection, replace = false) {
    setBusy(`connect:${connection.id}`);
    setQrConnection({
      ...connection,
      provider_status: 'connecting',
      qr_code: null,
      last_error: null,
    });
    setQrOpen(true);
    try {
      const response = await fetch('/api/whatsapp/mirror/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: connection.id, replace }),
      });
      const payload = (await response.json()) as MirrorConnection & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error || 'Falha ao iniciar conexão.');
      setQrConnection({ ...connection, ...payload, id: connection.id });
      await load();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Falha ao iniciar conexão.';
      setQrConnection((previous) =>
        previous
          ? { ...previous, provider_status: 'error', last_error: message }
          : null
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(connection: MirrorConnection) {
    if (!confirm(`Desconectar ${connection.display_name}?`)) return;
    setBusy(`disconnect:${connection.id}`);
    try {
      const response = await fetch('/api/whatsapp/mirror/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection_id: connection.id }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || 'Falha ao desconectar.');
      toast.success(`${connection.display_name} desconectado.`);
      setQrOpen(false);
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao desconectar.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveConnection() {
    if (!name.trim()) {
      toast.error('Informe um nome para identificar este WhatsApp.');
      return;
    }
    setBusy('save-channel');
    try {
      const response = await fetch('/api/whatsapp/connections', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection_id: editingId || undefined,
          display_name: name.trim(),
          default_pipeline_id: pipelineId === 'none' ? null : pipelineId,
          auto_create_deals: autoCreateDeals,
          send_read_receipts: sendReadReceipts,
        }),
      });
      const payload = (await response.json()) as {
        connection?: MirrorConnection;
        error?: string;
      };
      if (!response.ok || !payload.connection) {
        throw new Error(payload.error || 'Falha ao salvar canal.');
      }

      setFormOpen(false);
      toast.success(
        editingId ? 'Destino atualizado.' : 'Canal criado. Leia o QR Code.'
      );
      await load();
      if (!editingId) await connect(payload.connection, false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao salvar canal.'
      );
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <Card className="mt-4 max-w-5xl">
        <CardContent className="flex items-center justify-center py-10">
          <Loader2 className="text-primary size-5 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card className="mt-4 max-w-5xl">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">{singleChannel ? 'Conexão do WhatsApp' : 'Canais e funis'}</CardTitle>
              <p className="text-muted-foreground mt-1 text-sm">
                {singleChannel
                  ? 'Gerencie sua conexão e o funil que recebe os novos contatos.'
                  : 'Cada número recebe suas próprias conversas e encaminha novos contatos ao funil escolhido.'}
              </p>
            </div>
            {!singleChannel ? <div className="flex items-center gap-2">
              <Badge variant="outline">
                {data?.used_connections || 0} de {data?.max_connections || 1}{' '}
                canais
              </Badge>
              <Button size="sm" onClick={openCreate} disabled={!canAdd}>
                <Plus className="size-4" />
                Adicionar WhatsApp
              </Button>
            </div> : canAdd && (
              <Button size="sm" onClick={openCreate}>
                <QrCode className="size-4" />
                Conectar WhatsApp
              </Button>
            )}
          </div>
          {!singleChannel && !canAdd && (
            <p className="text-muted-foreground text-xs">
              O plano inclui 1 WhatsApp. Cada canal adicional custa{' '}
              {formatBrlFromCents(WHATSAPP_EXTRA_MONTHLY_CENTS)}/mês e precisa
              ser liberado na assinatura.
            </p>
          )}
        </CardHeader>
        <CardContent>
          {(data?.connections.length || 0) === 0 ? (
            <p className="text-muted-foreground text-sm">
              Conecte o WhatsApp para definir o funil que receberá os novos contatos.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data!.connections.map((connection) => {
                const pipeline = connection.default_pipeline_id
                  ? pipelinesById.get(connection.default_pipeline_id)
                  : null;
                const showConnectionControls = singleChannel || !connection.is_primary;
                const connecting =
                  connection.provider_status === 'connecting' ||
                  connection.provider_status === 'qr_pending';
                return (
                  <div key={connection.id} className="rounded-lg border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Smartphone className="text-primary size-4 shrink-0" />
                          <p className="truncate font-medium">
                            {connection.display_name}
                          </p>
                          {!singleChannel && connection.is_primary && (
                            <Badge variant="secondary" className="text-[10px]">
                              Principal
                            </Badge>
                          )}
                        </div>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {connection.phone || 'Número ainda não conectado'}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={statusClasses(connection.provider_status)}
                      >
                        {statusLabel(connection.provider_status)}
                      </Badge>
                    </div>

                    <div className="bg-muted/50 mt-3 rounded-md px-3 py-2 text-sm">
                      <span className="text-muted-foreground">
                        Novos contatos →{' '}
                      </span>
                      <strong>{pipeline?.name || 'selecionar funil'}</strong>
                      <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                        <span>
                          Negócios:{' '}
                          {connection.auto_create_deals
                            ? 'criação automática'
                            : 'criação manual'}
                        </span>
                        <span>
                          Leitura:{' '}
                          {connection.send_read_receipts
                            ? 'confirma no WhatsApp'
                            : 'triagem silenciosa'}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEdit(connection)}
                      >
                        <Pencil className="size-3.5" />
                        Configurar destino
                      </Button>
                      {showConnectionControls &&
                        connection.provider_status === 'connected' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (
                                confirm(
                                  `Trocar o número de ${connection.display_name}?`
                                )
                              ) {
                                void connect(connection, true);
                              }
                            }}
                          >
                            <RotateCcw className="size-3.5" /> Trocar
                          </Button>
                        )}
                      {showConnectionControls &&
                        !connecting &&
                        connection.provider_status !== 'connected' && (
                          <Button
                            size="sm"
                            onClick={() => void connect(connection)}
                          >
                            <QrCode className="size-3.5" /> Conectar
                          </Button>
                        )}
                      {showConnectionControls && connecting && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setQrConnection(connection);
                            setQrOpen(true);
                          }}
                        >
                          <QrCode className="size-3.5" /> Ver QR Code
                        </Button>
                      )}
                      {showConnectionControls &&
                        connection.provider_status !== 'disconnected' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === `disconnect:${connection.id}`}
                            onClick={() => void disconnect(connection)}
                          >
                            <Unplug className="size-3.5" /> Desconectar
                          </Button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingId ? 'Configurar canal' : singleChannel ? 'Conectar WhatsApp' : 'Adicionar WhatsApp'}
            </DialogTitle>
            <DialogDescription>
              Dê um nome claro e escolha o funil que receberá automaticamente os
              novos contatos.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="mirror-channel-name">Nome do canal</Label>
              <Input
                id="mirror-channel-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex.: Imobiliária"
              />
            </div>
            <div className="space-y-2">
              <Label>Funil de destino</Label>
              <Select
                value={pipelineId}
                onValueChange={(value) => setPipelineId(value || 'none')}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem destino automático</SelectItem>
                  {(data?.pipelines || []).map((pipeline) => (
                    <SelectItem key={pipeline.id} value={pipeline.id}>
                      {pipeline.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                Quando a criação automática estiver ligada, a oportunidade entra
                em “Novo Lead” ou na primeira coluna do funil.
              </p>
            </div>
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="mirror-auto-create-deals">
                    Criar negócio automaticamente
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    Desative para manter o contato e a conversa, mas decidir
                    manualmente quem será lançado no funil.
                  </p>
                </div>
                <Switch
                  id="mirror-auto-create-deals"
                  checked={autoCreateDeals}
                  onCheckedChange={setAutoCreateDeals}
                  aria-label="Criar negócio automaticamente"
                />
              </div>
              <div className="border-border border-t pt-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="mirror-send-read-receipts">
                      Confirmar leitura no WhatsApp
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      Desativado mantém a triagem silenciosa: abrir no DOMINA
                      não envia os tracinhos azuis ao contato.
                    </p>
                  </div>
                  <Switch
                    id="mirror-send-read-receipts"
                    checked={sendReadReceipts}
                    onCheckedChange={setSendReadReceipts}
                    aria-label="Confirmar leitura no WhatsApp"
                  />
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void saveConnection()}
              disabled={busy === 'save-channel'}
            >
              {busy === 'save-channel' && (
                <Loader2 className="size-4 animate-spin" />
              )}
              {editingId ? 'Salvar' : 'Criar e conectar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {qrConnection?.provider_status === 'connected'
                ? 'WhatsApp conectado'
                : `Conectar ${qrConnection?.display_name || 'WhatsApp'}`}
            </DialogTitle>
            <DialogDescription>
              {qrConnection?.provider_status === 'connected'
                ? 'Este canal já está pronto para receber e responder conversas.'
                : 'No celular, abra Aparelhos conectados e leia o QR Code.'}
            </DialogDescription>
          </DialogHeader>
          {qrConnection?.provider_status === 'connected' ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <CheckCircle2 className="size-14 text-emerald-600" />
              <p className="font-medium">Conexão realizada com sucesso</p>
              {qrConnection.phone && (
                <p className="text-muted-foreground text-sm">
                  {qrConnection.phone}
                </p>
              )}
            </div>
          ) : qrConnection?.provider_status === 'error' ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              {qrConnection.last_error || 'Não foi possível gerar o QR Code.'}
            </div>
          ) : (
            <div className="flex min-h-72 items-center justify-center rounded-lg border bg-white p-4">
              {qrConnection?.qr_code ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrConnection.qr_code}
                  alt={`QR Code de ${qrConnection.display_name}`}
                  className="aspect-square w-full max-w-64 object-contain"
                />
              ) : (
                <div className="text-muted-foreground flex flex-col items-center gap-3 text-sm">
                  <Loader2 className="text-primary size-8 animate-spin" />
                  Preparando QR Code…
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            {qrConnection?.provider_status === 'error' && (
              <Button onClick={() => void connect(qrConnection, true)}>
                <RotateCcw className="size-4" /> Tentar novamente
              </Button>
            )}
            {qrConnection?.provider_status === 'connected' && (
              <Button onClick={() => setQrOpen(false)}>Concluir</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
