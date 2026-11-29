const STATUS_LABELS: Record<string, string> = {
  draft: 'Rascunho',
  running: 'Em execução',
  paused: 'Pausado',
  completed: 'Concluído',
  scheduled: 'Agendado',
  pending: 'Aguardando',
  queued: 'Na fila',
  processing: 'Processando',
  sent: 'Enviado',
  failed: 'Falhou',
  skipped: 'Ignorado',
  cancelled: 'Cancelado',
  connected: 'Conectado',
  disconnected: 'Desconectado',
  connecting: 'Conectando',
  error: 'Desconectado — confira a conexão',
  qr: 'Aguardando leitura do QR Code',
};
const AUDIENCE_LABELS: Record<string, string> = {
  manual: 'Seleção individual',
  tags: 'Por etiquetas',
  stages: 'Por etapas do funil',
  all: 'Todos os contatos',
};
export function operationalStatusLabel(status: string) {
  return STATUS_LABELS[status] ?? 'Status não reconhecido';
}
export function audienceLabel(mode: string) {
  return AUDIENCE_LABELS[mode] ?? 'Seleção de contatos';
}
