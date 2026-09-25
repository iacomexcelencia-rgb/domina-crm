import { type NextRequest, NextResponse } from 'next/server';

import {
  bookingAvailability,
  loadPublicBookingType,
  publicBookingTypeView,
} from '@/lib/booking/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  createSignedToken,
  hashTokenSecret,
  randomTokenSecret,
  verifySignedToken,
} from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function requesterKey(request: NextRequest) {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}

function tokenBookingTypeId(token: string) {
  const payload = verifySignedToken<{ bookingTypeId: string }>(
    token,
    'booking_type'
  );
  if (typeof payload.bookingTypeId !== 'string')
    throw new Error('Invalid booking token');
  return payload.bookingTypeId;
}

function validDate(value: string | null) {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const limit = checkRateLimit(
    `public-booking-read:${requesterKey(request)}`,
    RATE_LIMITS.invitationPeek
  );
  if (!limit.success) return rateLimitResponse(limit);
  try {
    const { token } = await params;
    const bookingTypeId = tokenBookingTypeId(token);
    const admin = supabaseAdmin();
    const bookingType = await loadPublicBookingType(admin, bookingTypeId);
    if (!bookingType)
      return NextResponse.json(
        { error: 'Agenda indisponível.' },
        { status: 404 }
      );
    const date = request.nextUrl.searchParams.get('date');
    if (!date) {
      return NextResponse.json({
        bookingType: publicBookingTypeView(bookingType),
      });
    }
    if (!validDate(date))
      return NextResponse.json({ error: 'Data inválida.' }, { status: 400 });
    const today = new Date();
    const target = new Date(`${date}T12:00:00.000Z`);
    const max = new Date(
      today.getTime() + bookingType.booking_window_days * 86_400_000
    );
    if (
      !Number.isFinite(target.getTime()) ||
      target < new Date(today.toDateString()) ||
      target > max
    ) {
      return NextResponse.json({ slots: [] });
    }
    const slots = await bookingAvailability({ db: admin, bookingType, date });
    return NextResponse.json({
      bookingType: publicBookingTypeView(bookingType),
      date,
      slots,
    });
  } catch {
    return NextResponse.json(
      { error: 'Link de agendamento inválido.' },
      { status: 404 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const limit = checkRateLimit(
    `public-booking-write:${requesterKey(request)}`,
    RATE_LIMITS.invitationRedeem
  );
  if (!limit.success) return rateLimitResponse(limit);
  try {
    const { token } = await params;
    const bookingTypeId = tokenBookingTypeId(token);
    const body = (await request.json().catch(() => null)) as {
      date?: string;
      start?: string;
      name?: string;
      email?: string;
      phone?: string;
      timezone?: string;
      notes?: string;
    } | null;
    const idempotencyKey = request.headers.get('idempotency-key')?.trim();
    if (
      !body ||
      !validDate(body.date || null) ||
      !body.start ||
      !body.name?.trim() ||
      !body.email?.trim() ||
      !body.phone?.trim() ||
      !idempotencyKey ||
      idempotencyKey.length > 160
    ) {
      return NextResponse.json(
        { error: 'Dados da reserva incompletos.' },
        { status: 400 }
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
      return NextResponse.json({ error: 'E-mail inválido.' }, { status: 400 });
    }
    const admin = supabaseAdmin();
    const bookingType = await loadPublicBookingType(admin, bookingTypeId);
    if (!bookingType)
      return NextResponse.json(
        { error: 'Agenda indisponível.' },
        { status: 404 }
      );
    const { data: existing } = await admin
      .from('booking_reservations')
      .select('id,status,manage_nonce_encrypted')
      .eq('account_id', bookingType.account_id)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (existing) {
      const manageToken = createSignedToken(
        'booking_manage',
        {
          reservationId: existing.id,
          nonce: decrypt(existing.manage_nonce_encrypted),
        },
        400 * 24 * 60 * 60
      );
      return NextResponse.json({
        reservation: {
          id: existing.id,
          status: existing.status,
          manageUrl: `${new URL(request.url).origin}/booking/manage/${manageToken}`,
        },
        confirmationMessage: bookingType.confirmation_message,
      });
    }
    const slots = await bookingAvailability({
      db: admin,
      bookingType,
      date: body.date!,
    });
    if (!slots.some((slot) => slot.start === body.start)) {
      return NextResponse.json(
        { error: 'Horário não está mais disponível.' },
        { status: 409 }
      );
    }
    const manageNonce = randomTokenSecret();
    const { data, error } = await admin.rpc(
      'create_public_booking_reservation',
      {
        target_booking_type_id: bookingType.id,
        target_idempotency_key: idempotencyKey,
        target_manage_nonce_hash: hashTokenSecret(manageNonce),
        target_manage_nonce_encrypted: encrypt(manageNonce),
        target_starts_at: body.start,
        target_guest_name: body.name.trim().slice(0, 160),
        target_guest_email: body.email.trim().toLowerCase().slice(0, 254),
        target_guest_phone: body.phone.trim().slice(0, 40),
        target_guest_timezone: (body.timezone || bookingType.timezone).slice(
          0,
          100
        ),
        target_notes: body.notes?.trim().slice(0, 2000) || null,
      }
    );
    if (error) {
      if (
        error.code === '23P01' ||
        error.message.includes('no longer available')
      ) {
        return NextResponse.json(
          { error: 'Horário não está mais disponível.' },
          { status: 409 }
        );
      }
      throw error;
    }
    const reservation = Array.isArray(data) ? data[0] : data;
    const manageToken = createSignedToken(
      'booking_manage',
      { reservationId: reservation.id, nonce: manageNonce },
      400 * 24 * 60 * 60
    );
    return NextResponse.json(
      {
        reservation: {
          id: reservation.id,
          status: reservation.status,
          manageUrl: `${new URL(request.url).origin}/booking/manage/${manageToken}`,
        },
        confirmationMessage: bookingType.confirmation_message,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error(
      '[public booking] failed',
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { error: 'Não foi possível concluir o agendamento.' },
      { status: 500 }
    );
  }
}
