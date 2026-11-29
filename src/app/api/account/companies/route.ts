import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { COMPANY_COOKIE, MAIN_OWNER_ID, UUID } from '@/lib/auth/company-context';

type Choice = { id: string; name: string; active: boolean; home: boolean };

function selectionResponse(choices: Choice[]) {
  const response = NextResponse.json({ companies: choices }, { headers: { 'Cache-Control': 'private, no-store' } });
  const active = choices.find(choice => choice.active);
  if (active && !active.home) {
    response.cookies.set(COMPANY_COOKIE, active.id, { path: '/', sameSite: 'strict', secure: process.env.NODE_ENV === 'production' });
  } else response.cookies.delete(COMPANY_COOKIE);
  return response;
}

export async function GET() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return new Response(null, { status: 401 });
  if (user.id !== MAIN_OWNER_ID) return selectionResponse([]);
  const { data, error } = await db.rpc('owner_company_choices');
  if (error) return new Response(null, { status: 503 });
  return selectionResponse(data ?? []);
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user || user.id !== MAIN_OWNER_ID) return new Response(null, { status: user ? 403 : 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.target !== 'string' || typeof body.current !== 'string' ||
      !UUID.test(body.target) || !UUID.test(body.current)) return new Response(null, { status: 400 });
  const { error } = await db.rpc('switch_owner_company', { target_id: body.target, expected_id: body.current });
  if (error) return new Response(null, { status: error.code === '40001' ? 409 : error.code === '42501' ? 403 : 503 });
  return GET();
}
