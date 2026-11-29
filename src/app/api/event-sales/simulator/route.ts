import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requireAccountFeature } from '@/lib/product-access/server';
import { requireSs27Account } from '@/lib/event-sales/scope';
import { SS27 } from '@/lib/event-sales/ss27';
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit';
import { loadAiConfig } from '@/lib/ai/config';
import { AiError } from '@/lib/ai/types';
import { eventSalesFacts } from '@/lib/event-sales/turn';
import { parseSimulatorInput, simulateEventSalesTurn } from '@/lib/event-sales/simulator';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireAccountFeature('agents', 'agent');
    await requireSs27Account(supabase, accountId);
    const limit = checkRateLimit(`fabi-simulator:${userId}`, RATE_LIMITS.aiDraft);
    if (!limit.success) return rateLimitResponse(limit);
    const raw = await request.text();
    if (raw.length > 100_000) return NextResponse.json({ error: 'Conversa muito extensa.' }, { status: 413 });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { body = null; }
    const input = parseSimulatorInput(body);
    if (!input) return NextResponse.json({ error: 'Envie uma mensagem válida para simular.' }, { status: 400 });
    // Read the saved operation even when paused; never activate it to run a test.
    const { data: operation, error } = await supabase.from('event_sales_operations')
      .select('id,account_id,name,event_url,pix_url,card_url,pix_key,pix_recipient_name,card_quantity_selectable,pix_price,card_price,knowledge_text,agent_brief,ai_enabled,status')
      .eq('account_id', accountId).eq('name', SS27.name).maybeSingle();
    if (error) throw error;
    if (!operation) return NextResponse.json({ error: 'Configure e salve a operação da Fabi primeiro.' }, { status: 409 });
    const config = await loadAiConfig(supabase, accountId, { requireActive: false });
    if (!config) return NextResponse.json({ error: 'Salve o provedor e a chave de IA em Configuração.' }, { status: 409 });
    const result = await simulateEventSalesTurn(input, config, eventSalesFacts(operation));
    return NextResponse.json({ ...result, configuration: {
      provider: config.provider, model: config.model,
      liveEnabled: config.isActive && operation.ai_enabled && operation.status === 'running',
    } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AiError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return toErrorResponse(error);
  }
}
