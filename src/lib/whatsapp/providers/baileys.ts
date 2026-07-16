import type {
  ProviderConnectionResult,
  ProviderSendResult,
} from './types'

function statusFromRow(row: Record<string, unknown>) {
  const status = row.provider_status
  if (
    status === 'connected' ||
    status === 'qr_pending' ||
    status === 'connecting' ||
    status === 'error' ||
    status === 'disconnected' ||
    status === 'not_configured'
  ) {
    return status
  }
  return 'disconnected'
}

export async function connectBaileys(
  row: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  const existingStatus = statusFromRow(row)
  if (existingStatus === 'connected') {
    return {
      status: 'connected',
      qrCode: null,
      message: 'DOMINA Mirror ja esta conectado.',
    }
  }

  const qrCode =
    typeof row.provider_qr_code === 'string' ? row.provider_qr_code : null

  return {
    status: qrCode ? 'qr_pending' : 'connecting',
    qrCode,
    message: qrCode
      ? 'Leia o QR Code com o WhatsApp para espelhar.'
      : 'Sessao solicitada. O worker DOMINA Mirror vai gerar o QR Code.',
  }
}

export async function getBaileysStatus(
  row: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  return {
    status: statusFromRow(row),
    qrCode:
      typeof row.provider_qr_code === 'string' ? row.provider_qr_code : null,
    message:
      typeof row.provider_last_error === 'string'
        ? row.provider_last_error
        : null,
  }
}

export async function disconnectBaileys(): Promise<ProviderConnectionResult> {
  return {
    status: 'disconnected',
    qrCode: null,
    message: 'Sessao DOMINA Mirror marcada para desconexao.',
  }
}

export async function sendBaileysText(): Promise<ProviderSendResult> {
  throw new Error(
    'DOMINA Mirror e somente leitura. O envio pelo CRM esta desativado.',
  )
}
