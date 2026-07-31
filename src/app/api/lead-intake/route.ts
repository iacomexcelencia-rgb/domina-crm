import { NextRequest, NextResponse } from 'next/server'

import {
  requireActiveAccount,
  toErrorResponse,
} from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import type {
  LeadIntakeClassificationResult,
  LeadIntakeItem,
  LeadIntakePipeline,
  LeadIntakeQueueResponse,
} from '@/lib/lead-intake/types'
import {
  LeadIntakeValidationError,
  parseLeadIntakeClassificationBody,
  parseLeadIntakeQueueParams,
} from '@/lib/lead-intake/validation'

interface QueueRow {
  id: string
  contact_id: string
  conversation_id: string | null
  latest_message_text: string | null
  latest_message_at: string
  created_at: string
}

interface ContactRow {
  id: string
  name: string | null
  phone: string | null
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireActiveAccount('viewer')
    const { limit, offset } = parseLeadIntakeQueueParams(
      request.nextUrl.searchParams,
    )

    const [queueResult, pipelinesResult] = await Promise.all([
      supabase
        .from('lead_intake_queue')
        .select(
          'id, contact_id, conversation_id, latest_message_text, latest_message_at, created_at',
          { count: 'exact' },
        )
        .eq('account_id', accountId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .range(offset, offset + limit - 1),
      supabase
        .from('pipelines')
        .select('id, name')
        .eq('account_id', accountId)
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
    ])

    if (queueResult.error) throw queueResult.error
    if (pipelinesResult.error) throw pipelinesResult.error

    const queueRows = (queueResult.data ?? []) as QueueRow[]
    const contactIds = [...new Set(queueRows.map((row) => row.contact_id))]
    let contacts: ContactRow[] = []

    if (contactIds.length > 0) {
      const contactsResult = await supabase
        .from('contacts')
        .select('id, name, phone')
        .eq('account_id', accountId)
        .in('id', contactIds)
      if (contactsResult.error) throw contactsResult.error
      contacts = (contactsResult.data ?? []) as ContactRow[]
    }

    const contactsById = new Map(
      contacts.map((contact) => [contact.id, contact]),
    )
    const items: LeadIntakeItem[] = queueRows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      conversationId: row.conversation_id,
      contact: contactsById.get(row.contact_id) ?? {
        id: row.contact_id,
        name: null,
        phone: null,
      },
      latestMessageText: row.latest_message_text,
      latestMessageAt: row.latest_message_at,
      createdAt: row.created_at,
    }))

    const response: LeadIntakeQueueResponse = {
      items,
      pipelines: (pipelinesResult.data ?? []) as LeadIntakePipeline[],
      total: queueResult.count ?? 0,
      limit,
      offset,
    }
    return NextResponse.json(response)
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } =
      await requireActiveAccount('agent')
    const classifications = parseLeadIntakeClassificationBody(
      await request.json(),
    )
    const queueIds = classifications.map((item) => item.queueId)
    const pipelineIds = [
      ...new Set(classifications.map((item) => item.pipelineId)),
    ]

    const [queueResult, pipelinesResult] = await Promise.all([
      supabase
        .from('lead_intake_queue')
        .select('id')
        .eq('account_id', accountId)
        .in('id', queueIds),
      supabase
        .from('pipelines')
        .select('id')
        .eq('account_id', accountId)
        .eq('is_active', true)
        .in('id', pipelineIds),
    ])

    if (queueResult.error) throw queueResult.error
    if (pipelinesResult.error) throw pipelinesResult.error
    if ((queueResult.data?.length ?? 0) !== queueIds.length) {
      return NextResponse.json(
        { error: 'Uma ou mais pendências não pertencem a esta conta.' },
        { status: 404 },
      )
    }
    if ((pipelinesResult.data?.length ?? 0) !== pipelineIds.length) {
      return NextResponse.json(
        { error: 'Selecione um funil ativo desta conta.' },
        { status: 400 },
      )
    }

    const results: LeadIntakeClassificationResult[] = []
    for (const item of classifications) {
      const { data, error } = await supabaseAdmin().rpc(
        'classify_lead_intake',
        {
          p_queue_id: item.queueId,
          p_pipeline_id: item.pipelineId,
          p_user_id: userId,
        },
      )
      if (error) throw error
      results.push({
        queueId: item.queueId,
        pipelineId: item.pipelineId,
        dealId: data as string,
      })
    }

    return NextResponse.json({ results })
  } catch (error) {
    if (error instanceof LeadIntakeValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: 'Corpo da requisição inválido.' },
        { status: 400 },
      )
    }
    return toErrorResponse(error)
  }
}
