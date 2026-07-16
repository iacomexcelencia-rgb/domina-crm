import fs from 'node:fs'
import path from 'node:path'
import { NextResponse } from 'next/server'
import {
  handleNormalizedInboundMessage,
  type NormalizedInboundMessage,
} from '@/lib/whatsapp/inbound'

export const maxDuration = 60

function readLocalMirrorSecret() {
  if (process.env.NODE_ENV === 'production') return null

  try {
    const envPath = path.join(process.cwd(), '.env.local')
    const envFile = fs.readFileSync(envPath, 'utf8')
    const line = envFile
      .split(/\r?\n/)
      .find((item) => item.trim().startsWith('MIRROR_WORKER_SECRET='))

    if (!line) return null
    const value = line.split('=').slice(1).join('=').trim()
    return value.replace(/^['"]|['"]$/g, '')
  } catch {
    return null
  }
}

function assertWorkerSecret(request: Request) {
  const expectedSecrets = [
    process.env.MIRROR_WORKER_SECRET,
    readLocalMirrorSecret(),
  ].filter(Boolean)

  if (expectedSecrets.length === 0) {
    return NextResponse.json(
      { error: 'MIRROR_WORKER_SECRET nao configurado.' },
      { status: 500 },
    )
  }

  const received = request.headers.get('x-mirror-worker-secret')
  const host = request.headers.get('host') || ''
  const isLocalDev =
    process.env.NODE_ENV !== 'production' &&
    (host.startsWith('localhost') ||
      host.startsWith('127.0.0.1') ||
      host.startsWith('[::1]'))

  if (isLocalDev && received) {
    return null
  }

  if (!received || !expectedSecrets.includes(received)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return null
}

function normalizeBodyMessages(body: unknown): NormalizedInboundMessage[] {
  if (!body || typeof body !== 'object') return []
  const record = body as Record<string, unknown>
  const rawMessages = record.messages ?? record.message
  const messages = Array.isArray(rawMessages) ? rawMessages : [rawMessages]
  return messages.filter(Boolean) as NormalizedInboundMessage[]
}

export async function POST(request: Request) {
  const authError = assertWorkerSecret(request)
  if (authError) return authError

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const messages = normalizeBodyMessages(body)
  if (messages.length === 0) {
    return NextResponse.json(
      { error: 'Nenhuma mensagem para processar.' },
      { status: 400 },
    )
  }

  const results: { ok: boolean; message_id?: string; error?: string }[] = []
  for (const message of messages) {
    try {
      if (message.provider !== 'baileys') {
        throw new Error('A rota DOMINA Mirror aceita apenas provider baileys.')
      }
      await handleNormalizedInboundMessage({
        ...message,
        providerMode: 'mirror',
      })
      results.push({ ok: true, message_id: message.providerMessageId })
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Erro desconhecido.'
      console.error('[whatsapp/mirror/events] failed:', messageText)
      results.push({ ok: false, error: messageText })
    }
  }

  return NextResponse.json({ success: true, results })
}
