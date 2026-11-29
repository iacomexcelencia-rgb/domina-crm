'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Loader2,
  PlugZap,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SettingsPanelHead } from './settings-panel-head';
import { MirrorChannelsManager } from './mirror-channels-manager';
import { useAuth } from '@/hooks/use-auth';

type Provider = 'meta' | 'evolution' | 'zapi' | 'baileys';
type QrProvider = Exclude<Provider, 'meta'>;
type ExternalQrProvider = Exclude<QrProvider, 'baileys'>;

type ProviderStatus =
  | 'not_configured'
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'error';

interface ProviderConfigResponse {
  configured: boolean;
  provider: Provider;
  provider_mode?: 'full' | 'mirror';
  provider_status: ProviderStatus | 'connected' | 'disconnected';
  status?: 'connected' | 'disconnected';
  phone_number_id?: string | null;
  waba_id?: string | null;
  registered_at?: string | null;
  last_registration_error?: string | null;
  provider_base_url?: string | null;
  provider_instance_id?: string | null;
  provider_instance_name?: string | null;
  provider_phone?: string | null;
  provider_webhook_url?: string | null;
  provider_qr_code?: string | null;
  provider_qr_updated_at?: string | null;
  provider_qr_expires_at?: string | null;
  provider_desired_state?: 'connected' | 'disconnected';
  provider_session_generation?: number;
  provider_connection_started_at?: string | null;
  provider_worker_heartbeat_at?: string | null;
  provider_last_error?: string | null;
  has_provider_api_key?: boolean;
  has_provider_instance_token?: boolean;
  has_provider_client_token?: boolean;
}

interface MirrorStatusResponse {
  configured: boolean;
  provider: 'baileys';
  provider_mode: 'mirror';
  provider_status: ProviderStatus;
  qr_code: string | null;
  qr_updated_at: string | null;
  qr_expires_at: string | null;
  phone: string | null;
  last_error: string | null;
  worker_online: boolean;
  worker_heartbeat_at: string | null;
  connection_started_at: string | null;
  session_generation: number;
}

const MASKED_TOKEN = '••••••••••••••••';

const providerCopy: Record<
  Provider,
  { label: string; description: string; badge: string }
> = {
  meta: {
    label: 'API oficial Meta',
    description:
      'Caminho recomendado para operação formal, templates e campanhas.',
    badge: 'Principal',
  },
  evolution: {
    label: 'Evolution API',
    description:
      'Conexão rápida por QR Code para atendimento 1:1 e automações leves.',
    badge: 'QR Code',
  },
  zapi: {
    label: 'Z-API',
    description:
      'Conexão rápida por QR Code usando uma instância externa da Z-API.',
    badge: 'QR Code',
  },
  baileys: {
    label: 'DOMINA Mirror',
    description:
      'Conexão por QR Code para enviar e receber mensagens e arquivos pelo CRM.',
    badge: 'QR Code',
  },
};

function statusLabel(status: ProviderConfigResponse['provider_status']) {
  if (status === 'connected') return 'Conectado';
  if (status === 'qr_pending') return 'Aguardando leitura';
  if (status === 'connecting') return 'Conectando';
  if (status === 'error') return 'Erro';
  if (status === 'not_configured') return 'Não configurado';
  return 'Desconectado';
}

function statusTone(status: ProviderConfigResponse['provider_status']) {
  if (status === 'connected')
    return 'border-emerald-300 bg-emerald-50 text-emerald-700';
  if (status === 'qr_pending' || status === 'connecting') {
    return 'border-amber-300 bg-amber-50 text-amber-700';
  }
  if (status === 'error') return 'border-red-300 bg-red-50 text-red-700';
  return 'border-border bg-muted text-muted-foreground';
}

export function WhatsAppConfig() {
  const { capabilities, profileLoading, account } = useAuth();
  if (profileLoading) return null;
  const managedMirror = capabilities?.limits.mirror_only === true;
  const singleChannel = managedMirror && account?.max_whatsapp_connections === 1;
  if (managedMirror && !singleChannel) {
    return <MirrorChannelsManager />;
  }
  return <WhatsAppProviderSettings singleChannel={singleChannel} />;
}

function WhatsAppProviderSettings({ singleChannel }: { singleChannel: boolean }) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Provider>('meta');
  const [config, setConfig] = useState<ProviderConfigResponse | null>(null);
  const [mirrorDialogOpen, setMirrorDialogOpen] = useState(false);
  const [mirrorStatus, setMirrorStatus] = useState<MirrorStatusResponse | null>(
    null
  );

  const [metaForm, setMetaForm] = useState({
    phoneNumberId: '',
    wabaId: '',
    accessToken: '',
    verifyToken: '',
    pin: '',
    tokenEdited: false,
  });

  const [evolutionForm, setEvolutionForm] = useState({
    baseUrl: 'https://api.evoai.app',
    instanceName: '',
    apiKey: '',
    instanceToken: '',
    phone: '',
  });

  const [zapiForm, setZapiForm] = useState({
    baseUrl: 'https://api.z-api.io',
    instanceId: '',
    instanceToken: '',
    clientToken: '',
    phone: '',
  });

  const webhookUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/api/whatsapp/webhook`;
  }, []);

  const loadConfig = useCallback(async (showInitialLoader = false) => {
    if (showInitialLoader) setLoading(true);
    try {
      const res = await fetch('/api/whatsapp/providers', { method: 'GET' });
      const data = (await res.json()) as ProviderConfigResponse;
      if (!res.ok) throw new Error((data as { error?: string }).error);

      setConfig(data);
      setActiveTab(data.provider || 'meta');
      setMetaForm((prev) => ({
        ...prev,
        phoneNumberId: data.phone_number_id || '',
        wabaId: data.waba_id || '',
        accessToken: data.phone_number_id ? MASKED_TOKEN : '',
        verifyToken: '',
        pin: '',
        tokenEdited: false,
      }));

      if (data.provider === 'evolution') {
        setEvolutionForm((prev) => ({
          ...prev,
          baseUrl: data.provider_base_url || prev.baseUrl,
          instanceName: data.provider_instance_name || '',
          apiKey: data.has_provider_api_key ? MASKED_TOKEN : '',
          instanceToken: data.has_provider_instance_token ? MASKED_TOKEN : '',
          phone: data.provider_phone || '',
        }));
      }

      if (data.provider === 'zapi') {
        setZapiForm((prev) => ({
          ...prev,
          baseUrl: data.provider_base_url || prev.baseUrl,
          instanceId: data.provider_instance_id || '',
          instanceToken: data.has_provider_instance_token ? MASKED_TOKEN : '',
          clientToken: data.has_provider_client_token ? MASKED_TOKEN : '',
          phone: data.provider_phone || '',
        }));
      }
    } catch (error) {
      console.error('[whatsapp-config] load failed:', error);
      toast.error('Não foi possível carregar a configuração do WhatsApp.');
    } finally {
      if (showInitialLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig(true);
  }, [loadConfig]);

  const applyMirrorStatus = useCallback((data: MirrorStatusResponse) => {
    setMirrorStatus(data);
    setConfig((previous) => ({
      ...(previous || {
        configured: data.configured,
        provider: 'baileys' as const,
      }),
      configured: data.configured,
      provider: 'baileys',
      provider_mode: 'mirror',
      provider_status: data.provider_status,
      provider_qr_code: data.qr_code,
      provider_qr_updated_at: data.qr_updated_at,
      provider_qr_expires_at: data.qr_expires_at,
      provider_phone: data.phone,
      provider_last_error: data.last_error,
      provider_worker_heartbeat_at: data.worker_heartbeat_at,
      provider_connection_started_at: data.connection_started_at,
      provider_session_generation: data.session_generation,
    }));
  }, []);

  const fetchMirrorStatus = useCallback(async () => {
    const response = await fetch('/api/whatsapp/mirror/status', {
      method: 'GET',
      cache: 'no-store',
    });
    const data = (await response.json()) as MirrorStatusResponse & {
      error?: string;
    };
    if (!response.ok)
      throw new Error(data.error || 'Falha ao consultar o espelhamento.');
    applyMirrorStatus(data);
    return data;
  }, [applyMirrorStatus]);

  useEffect(() => {
    if (!mirrorDialogOpen) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const data = await fetchMirrorStatus();
        if (cancelled) return;
        if (
          data.provider_status === 'connected' ||
          data.provider_status === 'error'
        )
          return;
      } catch (error) {
        if (!cancelled) {
          toast.error(
            error instanceof Error
              ? error.message
              : 'Falha ao consultar o QR Code.'
          );
        }
        return;
      }
      timer = setTimeout(poll, 2000);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [fetchMirrorStatus, mirrorDialogOpen]);

  async function saveMeta() {
    if (!metaForm.phoneNumberId.trim()) {
      toast.error('Informe o ID do número de telefone.');
      return false;
    }
    if (
      (!config || config.provider !== 'meta') &&
      (!metaForm.accessToken.trim() || !metaForm.tokenEdited)
    ) {
      toast.error('Informe o token permanente da Meta.');
      return false;
    }
    if (
      config?.provider === 'meta' &&
      !metaForm.tokenEdited &&
      metaForm.accessToken === MASKED_TOKEN
    ) {
      toast.error(
        'Informe novamente o token permanente para salvar alterações.'
      );
      return false;
    }

    setBusy('meta-save');
    try {
      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone_number_id: metaForm.phoneNumberId.trim(),
          waba_id: metaForm.wabaId.trim() || null,
          access_token: metaForm.accessToken.trim(),
          verify_token: metaForm.verifyToken.trim() || null,
          pin: metaForm.pin.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao salvar Meta.');

      if (data.registration_error) {
        toast.error(
          `Credenciais salvas, mas o registro falhou: ${data.registration_error}`
        );
      } else {
        toast.success('API oficial da Meta salva com sucesso.');
      }
      await loadConfig();
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao salvar Meta.'
      );
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function testMeta() {
    setBusy('meta-test');
    try {
      const res = await fetch('/api/whatsapp/config');
      const data = await res.json();
      if (data.connected) {
        toast.success('Conexão com a Meta validada.');
      } else {
        toast.error(data.message || 'A Meta não aceitou estas credenciais.');
      }
      await loadConfig();
    } catch {
      toast.error('Não foi possível testar a conexão com a Meta.');
    } finally {
      setBusy(null);
    }
  }

  async function resetMeta() {
    if (!confirm('Apagar a configuração atual do WhatsApp desta conta?'))
      return;
    setBusy('meta-reset');
    try {
      const res = await fetch('/api/whatsapp/config', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao redefinir.');
      toast.success('Configuração removida.');
      await loadConfig();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível redefinir.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveQrProvider(provider: QrProvider) {
    const body =
      provider === 'baileys'
        ? { provider }
        : provider === 'evolution'
          ? {
              provider,
              provider_base_url: evolutionForm.baseUrl,
              provider_instance_name: evolutionForm.instanceName,
              provider_api_key:
                evolutionForm.apiKey === MASKED_TOKEN
                  ? ''
                  : evolutionForm.apiKey,
              provider_instance_token:
                evolutionForm.instanceToken === MASKED_TOKEN
                  ? ''
                  : evolutionForm.instanceToken,
              provider_phone: evolutionForm.phone,
            }
          : {
              provider,
              provider_base_url: zapiForm.baseUrl,
              provider_instance_id: zapiForm.instanceId,
              provider_instance_token:
                zapiForm.instanceToken === MASKED_TOKEN
                  ? ''
                  : zapiForm.instanceToken,
              provider_client_token:
                zapiForm.clientToken === MASKED_TOKEN
                  ? ''
                  : zapiForm.clientToken,
              provider_phone: zapiForm.phone,
            };

    const res = await fetch('/api/whatsapp/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha ao salvar provedor.');
    setConfig(data);
    return data as ProviderConfigResponse;
  }

  async function handleSaveQr(provider: QrProvider) {
    setBusy(`${provider}-save`);
    try {
      await saveQrProvider(provider);
      toast.success(`${providerCopy[provider].label} salvo com sucesso.`);
      await loadConfig();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao salvar provedor.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function connectQr(provider: QrProvider) {
    setBusy(`${provider}-connect`);
    try {
      await saveQrProvider(provider);
      const res = await fetch('/api/whatsapp/providers/connect', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao gerar QR Code.');
      toast.success(
        data.qr_code
          ? 'QR Code gerado. Leia com o WhatsApp para conectar.'
          : 'Conexão iniciada. Consulte o status em alguns segundos.'
      );
      await loadConfig();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao conectar.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function refreshStatus() {
    setBusy('status');
    try {
      const res = await fetch('/api/whatsapp/providers/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao consultar status.');
      toast.success(`Status: ${statusLabel(data.provider_status)}`);
      await loadConfig();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao consultar status.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnectQr() {
    setBusy('disconnect');
    try {
      const res = await fetch('/api/whatsapp/providers/disconnect', {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao desconectar.');
      toast.success('Instância desconectada.');
      await loadConfig();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao desconectar.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function connectMirror(replace = false) {
    setBusy('baileys-connect');
    setMirrorDialogOpen(true);
    setMirrorStatus((previous) =>
      previous
        ? {
            ...previous,
            provider_status: 'connecting',
            qr_code: null,
            last_error: null,
          }
        : null
    );

    try {
      const response = await fetch('/api/whatsapp/mirror/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replace }),
      });
      const data = (await response.json()) as MirrorStatusResponse & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error || 'Falha ao iniciar o espelhamento.');
      applyMirrorStatus(data);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Falha ao iniciar o espelhamento.';
      setMirrorStatus((previous) =>
        previous
          ? { ...previous, provider_status: 'error', last_error: message }
          : {
              configured: false,
              provider: 'baileys',
              provider_mode: 'mirror',
              provider_status: 'error',
              qr_code: null,
              qr_updated_at: null,
              qr_expires_at: null,
              phone: null,
              last_error: message,
              worker_online: false,
              worker_heartbeat_at: null,
              connection_started_at: null,
              session_generation: 0,
            }
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnectMirror() {
    if (!confirm('Desconectar este WhatsApp do DOMINA Mirror?')) return;
    setBusy('baileys-disconnect');
    try {
      const response = await fetch('/api/whatsapp/mirror/disconnect', {
        method: 'POST',
      });
      const data = (await response.json()) as MirrorStatusResponse & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error || 'Falha ao desconectar o espelhamento.');
      applyMirrorStatus(data);
      setMirrorDialogOpen(false);
      toast.success('WhatsApp desconectado do DOMINA Mirror.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao desconectar.'
      );
    } finally {
      setBusy(null);
    }
  }

  async function replaceMirror() {
    if (!confirm('Trocar o WhatsApp conectado? A sessão atual será encerrada.'))
      return;
    await connectMirror(true);
  }

  function copy(text: string, label: string) {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copiado.`);
  }

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead
          title="Conexão do WhatsApp"
          description="Escolha entre API oficial da Meta, Evolution API, Z-API ou DOMINA Mirror."
        />
        <div className="flex items-center justify-center py-12">
          <Loader2 className="text-primary size-6 animate-spin" />
        </div>
      </section>
    );
  }

  const currentStatus = config?.provider_status || 'not_configured';
  const activeProvider = config?.provider || 'meta';

  return (
    <section className="animate-in fade-in-50 space-y-6 duration-200">
      <SettingsPanelHead
        title="Conexão do WhatsApp"
        description={singleChannel
          ? 'Escolha o provedor para o WhatsApp da empresa.'
          : 'A mesma caixa de entrada pode usar a API oficial da Meta ou uma conexão por QR Code.'}
      />

      <Alert className="border-amber-300 bg-amber-50 text-amber-950">
        <AlertTriangle className="size-4" />
        <AlertTitle>Use a conexão certa para cada operação</AlertTitle>
        <AlertDescription>
          Evolution e Z-API são alternativas não oficiais, indicadas para
          atendimento 1:1. DOMINA Mirror usa o WhatsApp Web para enviar e
          receber textos, imagens, documentos e áudios pelo CRM. Modelos
          aprovados pela Meta pertencem à API oficial. Agendamentos pelo Mirror
          dependem da liberação do recurso para a conta.
        </AlertDescription>
      </Alert>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {(['meta', 'evolution', 'zapi', 'baileys'] as Provider[]).map(
          (provider) => (
            <Card
              key={provider}
              className={activeProvider === provider ? 'border-primary/60' : ''}
            >
              <CardHeader className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">
                    {providerCopy[provider].label}
                  </CardTitle>
                  <Badge variant="outline">
                    {providerCopy[provider].badge}
                  </Badge>
                </div>
                <CardDescription>
                  {providerCopy[provider].description}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Badge
                  variant="outline"
                  className={
                    activeProvider === provider
                      ? statusTone(currentStatus)
                      : 'border-border bg-muted text-muted-foreground'
                  }
                >
                  {activeProvider === provider
                    ? statusLabel(currentStatus)
                    : 'Inativo'}
                </Badge>
              </CardContent>
            </Card>
          )
        )}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as Provider)}
      >
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="meta">
            <ShieldCheck className="size-4" />
            Oficial Meta
          </TabsTrigger>
          <TabsTrigger value="evolution">
            <QrCode className="size-4" />
            Evolution
          </TabsTrigger>
          <TabsTrigger value="zapi">
            <QrCode className="size-4" />
            Z-API
          </TabsTrigger>
          <TabsTrigger value="baileys">
            <Smartphone className="size-4" />
            DOMINA Mirror
          </TabsTrigger>
        </TabsList>

        <TabsContent value="meta" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
            <Card>
              <CardHeader>
                <CardTitle>API oficial da Meta</CardTitle>
                <CardDescription>
                  Recomendado para empresas, templates aprovados, campanhas e
                  maior previsibilidade operacional.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field label="ID do número de telefone">
                  <Input
                    value={metaForm.phoneNumberId}
                    onChange={(event) =>
                      setMetaForm((prev) => ({
                        ...prev,
                        phoneNumberId: event.target.value,
                      }))
                    }
                    placeholder="ex.: 100234567890123"
                  />
                </Field>

                <Field label="ID da conta WhatsApp Business">
                  <Input
                    value={metaForm.wabaId}
                    onChange={(event) =>
                      setMetaForm((prev) => ({
                        ...prev,
                        wabaId: event.target.value,
                      }))
                    }
                    placeholder="ex.: 100234567890456"
                  />
                </Field>

                <Field label="Token de acesso permanente">
                  <Input
                    type="password"
                    value={metaForm.accessToken}
                    onFocus={() => {
                      if (metaForm.accessToken === MASKED_TOKEN) {
                        setMetaForm((prev) => ({
                          ...prev,
                          accessToken: '',
                          tokenEdited: true,
                        }));
                      }
                    }}
                    onChange={(event) =>
                      setMetaForm((prev) => ({
                        ...prev,
                        accessToken: event.target.value,
                        tokenEdited: true,
                      }))
                    }
                    placeholder="Cole o token permanente da Meta"
                  />
                </Field>

                <Field label="Token de verificação do webhook">
                  <Input
                    value={metaForm.verifyToken}
                    onChange={(event) =>
                      setMetaForm((prev) => ({
                        ...prev,
                        verifyToken: event.target.value,
                      }))
                    }
                    placeholder="Crie uma palavra-chave de verificação"
                  />
                </Field>

                <Field label="PIN de duas etapas">
                  <Input
                    inputMode="numeric"
                    maxLength={6}
                    value={metaForm.pin}
                    onChange={(event) =>
                      setMetaForm((prev) => ({
                        ...prev,
                        pin: event.target.value.replace(/\D/g, '').slice(0, 6),
                      }))
                    }
                    placeholder="PIN de 6 dígitos"
                  />
                </Field>

                <div className="flex flex-wrap gap-2 pt-2">
                  <Button onClick={saveMeta} disabled={busy === 'meta-save'}>
                    {busy === 'meta-save' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-4" />
                    )}
                    Salvar Meta
                  </Button>
                  <Button
                    variant="outline"
                    onClick={testMeta}
                    disabled={busy === 'meta-test'}
                  >
                    {busy === 'meta-test' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-4" />
                    )}
                    Testar conexão
                  </Button>
                  <Button
                    variant="outline"
                    onClick={resetMeta}
                    disabled={busy === 'meta-reset'}
                  >
                    {busy === 'meta-reset' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <RotateCcw className="size-4" />
                    )}
                    Redefinir
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Webhook da Meta</CardTitle>
                <CardDescription>
                  Use esta URL no painel do app da Meta e assine o campo
                  messages.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={webhookUrl}
                    className="font-mono text-xs"
                  />
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={() => copy(webhookUrl, 'Webhook')}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
                {activeProvider === 'meta' && (
                  <StatusHint
                    status={currentStatus}
                    error={config?.last_registration_error}
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="evolution">
          <QrProviderPanel
            provider="evolution"
            config={config}
            form={evolutionForm}
            busy={busy}
            onChange={(field, value) =>
              setEvolutionForm((prev) => ({ ...prev, [field]: value }))
            }
            onSave={() => handleSaveQr('evolution')}
            onConnect={() => connectQr('evolution')}
            onStatus={refreshStatus}
            onDisconnect={disconnectQr}
          />
        </TabsContent>

        <TabsContent value="zapi">
          <QrProviderPanel
            provider="zapi"
            config={config}
            form={zapiForm}
            busy={busy}
            onChange={(field, value) =>
              setZapiForm((prev) => ({ ...prev, [field]: value }))
            }
            onSave={() => handleSaveQr('zapi')}
            onConnect={() => connectQr('zapi')}
            onStatus={refreshStatus}
            onDisconnect={disconnectQr}
          />
        </TabsContent>

        <TabsContent value="baileys">
          {(!singleChannel || activeProvider !== 'baileys') && (
            <SimplifiedBaileysMirrorPanel
              config={config}
              busy={busy}
              onConnect={() => void connectMirror(false)}
              onContinue={() => {
                setMirrorDialogOpen(true);
                void fetchMirrorStatus();
              }}
              onReplace={() => void replaceMirror()}
              onDisconnect={() => void disconnectMirror()}
            />
          )}
          {(!singleChannel || activeProvider === 'baileys') && (
            <MirrorChannelsManager singleChannel={singleChannel} />
          )}
        </TabsContent>
      </Tabs>

      <MirrorConnectDialog
        open={mirrorDialogOpen}
        status={mirrorStatus}
        busy={busy === 'baileys-connect'}
        onOpenChange={setMirrorDialogOpen}
        onRetry={() => void connectMirror(true)}
        onDisconnect={() => void disconnectMirror()}
      />
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function StatusHint({
  status,
  error,
}: {
  status: ProviderConfigResponse['provider_status'];
  error?: string | null;
}) {
  const connected = status === 'connected';
  return (
    <Alert className={connected ? 'border-emerald-300 bg-emerald-50' : ''}>
      {connected ? (
        <CheckCircle2 className="size-4 text-emerald-600" />
      ) : (
        <XCircle className="size-4 text-red-600" />
      )}
      <AlertTitle>
        {connected ? 'Conexão ativa' : 'Conexão pendente'}
      </AlertTitle>
      <AlertDescription>
        {connected
          ? 'A configuração ativa desta conta está pronta para uso.'
          : error || 'Salve e teste a conexão antes de usar o WhatsApp no CRM.'}
      </AlertDescription>
    </Alert>
  );
}

function LegacyBaileysMirrorPanel({
  config,
  busy,
  onSave,
  onConnect,
  onStatus,
  onDisconnect,
}: {
  config: ProviderConfigResponse | null;
  busy: string | null;
  onSave: () => void;
  onConnect: () => void;
  onStatus: () => void;
  onDisconnect: () => void;
}) {
  const provider = 'baileys' satisfies Provider;
  const isActive = config?.provider === provider;
  const status = isActive
    ? config?.provider_status || 'not_configured'
    : 'not_configured';
  const qrCode = isActive ? config?.provider_qr_code : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle>Espelhar WhatsApp sem API externa</CardTitle>
              <CardDescription>
                Conecte pelo QR Code do WhatsApp Web. Nesta primeira versão, o
                DOMINA apenas lê e organiza as conversas.
              </CardDescription>
            </div>
            <Badge variant="outline" className={statusTone(status)}>
              {statusLabel(status)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert className="border-blue-300 bg-blue-50 text-blue-950">
            <Smartphone className="size-4" />
            <AlertTitle>Modo espelhamento: somente leitura</AlertTitle>
            <AlertDescription>
              As mensagens recebidas e as respostas enviadas pelo celular
              aparecem na caixa de entrada. Envio pelo CRM, campanhas,
              templates, IA automática e fluxos de resposta ficam bloqueados
              nesse modo.
            </AlertDescription>
          </Alert>

          <Alert className="border-amber-300 bg-amber-50 text-amber-950">
            <AlertTriangle className="size-4" />
            <AlertTitle>Alternativa prática, não oficial</AlertTitle>
            <AlertDescription>
              Esta conexão usa WhatsApp Web por baixo. É útil para
              acompanhamento rápido, criação de contatos e oportunidades, mas
              não substitui a API oficial da Meta em operações formais.
            </AlertDescription>
          </Alert>

          <div className="flex flex-wrap gap-2 pt-2">
            <Button onClick={onSave} disabled={busy === 'baileys-save'}>
              {busy === 'baileys-save' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Smartphone className="size-4" />
              )}
              Ativar espelhamento
            </Button>
            <Button onClick={onConnect} disabled={busy === 'baileys-connect'}>
              {busy === 'baileys-connect' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <QrCode className="size-4" />
              )}
              Conectar com QR Code
            </Button>
            <Button
              variant="outline"
              onClick={onStatus}
              disabled={busy === 'status'}
            >
              {busy === 'status' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              Ver status
            </Button>
            <Button
              variant="outline"
              onClick={onDisconnect}
              disabled={!isActive || busy === 'disconnect'}
            >
              {busy === 'disconnect' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <XCircle className="size-4" />
              )}
              Desconectar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>QR Code do espelhamento</CardTitle>
          <CardDescription>
            Abra o WhatsApp no celular, entre em aparelhos conectados e leia o
            QR Code.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {qrCode ? (
            <div className="rounded-lg border bg-white p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrCode}
                alt="QR Code DOMINA Mirror"
                className="mx-auto aspect-square w-full max-w-64 object-contain"
              />
            </div>
          ) : (
            <div className="bg-muted text-muted-foreground flex aspect-square max-w-64 items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm">
              Ative o espelhamento e clique em Conectar com QR Code. O worker
              DOMINA Mirror precisa estar rodando para gerar o QR.
            </div>
          )}

          {isActive && config?.provider_last_error && (
            <Alert className="border-red-300 bg-red-50 text-red-950">
              <AlertTriangle className="size-4" />
              <AlertTitle>Erro do espelhamento</AlertTitle>
              <AlertDescription>{config.provider_last_error}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

void LegacyBaileysMirrorPanel;

function SimplifiedBaileysMirrorPanel({
  config,
  busy,
  onConnect,
  onContinue,
  onReplace,
  onDisconnect,
}: {
  config: ProviderConfigResponse | null;
  busy: string | null;
  onConnect: () => void;
  onContinue: () => void;
  onReplace: () => void;
  onDisconnect: () => void;
}) {
  const isActive = config?.provider === 'baileys';
  const status = isActive
    ? config?.provider_status || 'not_configured'
    : 'not_configured';
  const connected = status === 'connected';
  const connecting = status === 'connecting' || status === 'qr_pending';

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>DOMINA Mirror</CardTitle>
            <CardDescription>
              Envie, receba e organize no CRM as conversas do seu WhatsApp, sem
              API externa.
            </CardDescription>
          </div>
          <Badge variant="outline" className={statusTone(status)}>
            {statusLabel(status)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {connected ? (
          <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="size-5 text-emerald-700" />
            </span>
            <div>
              <p className="font-medium">WhatsApp conectado</p>
              <p className="text-sm text-emerald-800">
                {config?.provider_phone ||
                  'As novas conversas já serão espelhadas no DOMINA.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-muted/40 flex gap-3 rounded-lg border p-4">
            <Smartphone className="text-primary mt-0.5 size-5 shrink-0" />
            <div className="space-y-1 text-sm">
              <p className="text-foreground font-medium">
                Conexão rápida por QR Code
              </p>
              <p className="text-muted-foreground">
                As mensagens e os arquivos aparecem no DOMINA. Você pode responder
                pelo CRM ou pelo celular. A conexão usa uma integração não
                oficial do WhatsApp Web.
              </p>
            </div>
          </div>
        )}

        {status === 'error' && config?.provider_last_error && (
          <Alert className="border-red-300 bg-red-50 text-red-950">
            <AlertTriangle className="size-4" />
            <AlertTitle>Não foi possível conectar</AlertTitle>
            <AlertDescription>{config.provider_last_error}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap gap-2">
          {!connected && !connecting && (
            <Button onClick={onConnect} disabled={busy === 'baileys-connect'}>
              {busy === 'baileys-connect' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <QrCode className="size-4" />
              )}
              Conectar WhatsApp
            </Button>
          )}
          {connecting && (
            <Button onClick={onContinue}>
              <QrCode className="size-4" />
              Continuar conexão
            </Button>
          )}
          {connected && (
            <Button
              variant="outline"
              onClick={onReplace}
              disabled={busy === 'baileys-connect'}
            >
              <RotateCcw className="size-4" />
              Trocar WhatsApp
            </Button>
          )}
          {isActive &&
            status !== 'not_configured' &&
            status !== 'disconnected' && (
              <Button
                variant="outline"
                onClick={onDisconnect}
                disabled={busy === 'baileys-disconnect'}
              >
                {busy === 'baileys-disconnect' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <XCircle className="size-4" />
                )}
                Desconectar
              </Button>
            )}
        </div>
      </CardContent>
    </Card>
  );
}

function MirrorConnectDialog({
  open,
  status,
  busy,
  onOpenChange,
  onRetry,
  onDisconnect,
}: {
  open: boolean;
  status: MirrorStatusResponse | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onRetry: () => void;
  onDisconnect: () => void;
}) {
  const connected = status?.provider_status === 'connected';
  const failed = status?.provider_status === 'error';
  const qrCode = status?.qr_code;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {connected
              ? 'WhatsApp conectado'
              : failed
                ? 'Conexão não concluída'
                : 'Conectar WhatsApp'}
          </DialogTitle>
          <DialogDescription>
            {connected
              ? 'O DOMINA Mirror já está acompanhando as novas conversas.'
              : failed
                ? 'Confira a mensagem abaixo e tente novamente.'
                : 'Escaneie o QR Code pelo WhatsApp do celular.'}
          </DialogDescription>
        </DialogHeader>

        {connected ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex size-16 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="size-8 text-emerald-700" />
            </span>
            <div>
              <p className="font-medium">Conexão realizada com sucesso</p>
              {status?.phone && (
                <p className="text-muted-foreground text-sm">{status.phone}</p>
              )}
            </div>
          </div>
        ) : failed ? (
          <Alert className="border-red-300 bg-red-50 text-red-950">
            <AlertTriangle className="size-4" />
            <AlertTitle>Não foi possível gerar ou ler o QR Code</AlertTitle>
            <AlertDescription>
              {status?.last_error ||
                'O worker do DOMINA Mirror não respondeu a tempo.'}
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-4">
            <div className="flex min-h-72 items-center justify-center rounded-lg border bg-white p-4">
              {qrCode ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrCode}
                  alt="QR Code para conectar o WhatsApp"
                  className="aspect-square w-full max-w-64 object-contain"
                />
              ) : (
                <div className="text-muted-foreground flex flex-col items-center gap-3 text-center text-sm">
                  <Loader2 className="text-primary size-8 animate-spin" />
                  <div>
                    <p className="text-foreground font-medium">
                      Preparando seu QR Code
                    </p>
                    <p>Isso normalmente leva poucos segundos.</p>
                  </div>
                </div>
              )}
            </div>
            <ol className="text-muted-foreground grid gap-2 text-sm">
              <li>
                <strong className="text-foreground">1.</strong> Abra o WhatsApp
                no celular.
              </li>
              <li>
                <strong className="text-foreground">2.</strong> Toque em
                Aparelhos conectados.
              </li>
              <li>
                <strong className="text-foreground">3.</strong> Escolha Conectar
                um aparelho.
              </li>
              <li>
                <strong className="text-foreground">4.</strong> Aponte a câmera
                para este QR Code.
              </li>
            </ol>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {!connected && status?.configured && (
            <Button variant="ghost" onClick={onDisconnect}>
              Cancelar conexão
            </Button>
          )}
          {failed && (
            <Button onClick={onRetry} disabled={busy}>
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              Tentar novamente
            </Button>
          )}
          {connected && (
            <Button onClick={() => onOpenChange(false)}>Concluir</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QrProviderPanel({
  provider,
  config,
  form,
  busy,
  onChange,
  onSave,
  onConnect,
  onStatus,
  onDisconnect,
}: {
  provider: ExternalQrProvider;
  config: ProviderConfigResponse | null;
  form: Record<string, string>;
  busy: string | null;
  onChange: (field: string, value: string) => void;
  onSave: () => void;
  onConnect: () => void;
  onStatus: () => void;
  onDisconnect: () => void;
}) {
  const isActive = config?.provider === provider;
  const status = isActive
    ? config?.provider_status || 'not_configured'
    : 'not_configured';
  const qrCode = isActive ? config?.provider_qr_code : null;
  const label = providerCopy[provider].label;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle>{label}</CardTitle>
              <CardDescription>
                {providerCopy[provider].description}
              </CardDescription>
            </div>
            <Badge variant="outline" className={statusTone(status)}>
              {statusLabel(status)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="URL/base da API">
            <Input
              value={form.baseUrl || ''}
              onChange={(event) => onChange('baseUrl', event.target.value)}
              placeholder={
                provider === 'evolution'
                  ? 'https://api.sua-evolution.com'
                  : 'https://api.z-api.io'
              }
            />
          </Field>

          {provider === 'evolution' ? (
            <>
              <Field label="Nome da instância">
                <Input
                  value={form.instanceName || ''}
                  onChange={(event) =>
                    onChange('instanceName', event.target.value)
                  }
                  placeholder="ex.: domina-suzy"
                />
              </Field>
              <Field label="Chave global da Evolution API">
                <Input
                  type="password"
                  value={form.apiKey || ''}
                  onFocus={() => {
                    if (form.apiKey === MASKED_TOKEN) onChange('apiKey', '');
                  }}
                  onChange={(event) => onChange('apiKey', event.target.value)}
                  placeholder="Cole a apikey da Evolution"
                />
              </Field>
              <Field label="Token da instância (opcional)">
                <Input
                  type="password"
                  value={form.instanceToken || ''}
                  onFocus={() => {
                    if (form.instanceToken === MASKED_TOKEN) {
                      onChange('instanceToken', '');
                    }
                  }}
                  onChange={(event) =>
                    onChange('instanceToken', event.target.value)
                  }
                  placeholder="Opcional, se sua Evolution exigir"
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="ID da instância Z-API">
                <Input
                  value={form.instanceId || ''}
                  onChange={(event) =>
                    onChange('instanceId', event.target.value)
                  }
                  placeholder="ID da instância"
                />
              </Field>
              <Field label="Token da instância">
                <Input
                  type="password"
                  value={form.instanceToken || ''}
                  onFocus={() => {
                    if (form.instanceToken === MASKED_TOKEN) {
                      onChange('instanceToken', '');
                    }
                  }}
                  onChange={(event) =>
                    onChange('instanceToken', event.target.value)
                  }
                  placeholder="Token da instância"
                />
              </Field>
              <Field label="Client-Token">
                <Input
                  type="password"
                  value={form.clientToken || ''}
                  onFocus={() => {
                    if (form.clientToken === MASKED_TOKEN)
                      onChange('clientToken', '');
                  }}
                  onChange={(event) =>
                    onChange('clientToken', event.target.value)
                  }
                  placeholder="Client-Token da Z-API"
                />
              </Field>
            </>
          )}

          <Field label="Telefone conectado (opcional)">
            <Input
              value={form.phone || ''}
              onChange={(event) => onChange('phone', event.target.value)}
              placeholder="ex.: 5579999999999"
            />
          </Field>

          <div className="flex flex-wrap gap-2 pt-2">
            <Button onClick={onSave} disabled={busy === `${provider}-save`}>
              {busy === `${provider}-save` ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <PlugZap className="size-4" />
              )}
              Salvar provedor
            </Button>
            <Button
              onClick={onConnect}
              disabled={busy === `${provider}-connect`}
            >
              {busy === `${provider}-connect` ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <QrCode className="size-4" />
              )}
              Conectar com QR Code
            </Button>
            <Button
              variant="outline"
              onClick={onStatus}
              disabled={busy === 'status'}
            >
              {busy === 'status' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              Ver status
            </Button>
            <Button
              variant="outline"
              onClick={onDisconnect}
              disabled={!isActive || busy === 'disconnect'}
            >
              {busy === 'disconnect' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <XCircle className="size-4" />
              )}
              Desconectar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>QR Code</CardTitle>
          <CardDescription>
            Leia no WhatsApp do aparelho que será usado na operação.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {qrCode ? (
            <div className="rounded-lg border bg-white p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrCode}
                alt={`QR Code ${label}`}
                className="mx-auto aspect-square w-full max-w-64 object-contain"
              />
            </div>
          ) : (
            <div className="bg-muted text-muted-foreground flex aspect-square max-w-64 items-center justify-center rounded-lg border border-dashed text-center text-sm">
              Salve o provedor e clique em Conectar com QR Code.
            </div>
          )}

          {isActive && config?.provider_webhook_url && (
            <div className="space-y-2">
              <Label>Webhook configurado</Label>
              <Input
                readOnly
                value={config.provider_webhook_url}
                className="font-mono text-xs"
              />
            </div>
          )}

          {isActive && config?.provider_last_error && (
            <Alert className="border-red-300 bg-red-50 text-red-950">
              <AlertTriangle className="size-4" />
              <AlertTitle>Erro do provedor</AlertTitle>
              <AlertDescription>{config.provider_last_error}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
