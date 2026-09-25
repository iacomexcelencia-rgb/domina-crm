import { type NextRequest, NextResponse } from 'next/server';

import {
  bookingAvailability,
  loadPublicBookingType,
} from '@/lib/booking/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { hashTokenSecret, verifySignedToken } from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function requesterKey(request: NextRequest) {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  );
}

function managePayload(token: string) {
  const payload = verifySignedToken<{ reservationId: string; nonce: string }>(
    token,
    'booking_manage'
  );
  if (
    typeof payload.reservationId !== 'string' ||
    typeof payload.nonce !== 'string'
  ) {
    throw new Error('Invalid manage token');
  }
  return payload;
}

async function loadReservation(token: string) {
  const payload = managePayload(token);
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from('booking_reservations')
    .select(
      'id,account_id,booking_type_id,appointment_id,status,guest_name,guest_email,guest_phone,guest_timezone,manage_nonce_hash,created_at'
    )
    .eq('id', payload.reservationId)
    .eq('manage_nonce_hash', hashTokenSecret(payload.nonce))
    .maybeSingle();
  if (error) throw error;
  return { admin, payload, reservation: data };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const limit = checkRateLimit(
    `booking-manage-read:${requesterKey(request)}`,
    RATE_LIMITS.invitationPeek
  );
  if (!limit.success) return rateLimitResponse(limit);
  try {
    const { token } = await params;
    const { admin, reservation } = await loadReservation(token);
    if (!reservation)
      return NextResponse.json(
        { error: 'Reserva não encontrada.' },
        { status: 404 }
      );
    const [{ data: appointment }, bookingType] = await Promise.all([
      admin
        .from('contact_appointments')
        .select('id,title,scheduled_at,ends_at,timezone,status')
        .eq('id', reservation.appointment_id)
        .maybeSingle(),
      loadPublicBookingType(admin, reservation.booking_type_id),
    ]);
    const date = request.nextUrl.searchParams.get('date');
    const slots =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date) && bookingType
        ? await bookingAvailability({
            db: admin,
            bookingType,
            date,
            excludeAppointmentId: reservation.appointment_id,
          })
        : undefined;
    return NextResponse.json({
      reservation: {
        id: reservation.id,
        status: reservation.status,
        guestName: reservation.guest_name,
        guestEmail: reservation.guest_email,
        appointment,
      },
      bookingType: bookingType
        ? {
            name: bookingType.name,
            durationMinutes: bookingType.duration_minutes,
            timezone: bookingType.timezone,
            bookingWindowDays: bookingType.booking_window_days,
          }
        : null,
      ...(slots ? { date, slots } : {}),
    });
  } catch {
    return NextResponse.json(
      { error: 'Link de gerenciamento inválido.' },
      { status: 404 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const limit = checkRateLimit(
    `booking-manage-write:${requesterKey(request)}`,
    RATE_LIMITS.invitationRedeem
  );
  if (!limit.success) return rateLimitResponse(limit);
  try {
    const { token } = await params;
    const { admin, payload, reservation } = await loadReservation(token);
    if (!reservation)
      return NextResponse.json(
        { error: 'Reserva não encontrada.' },
        { status: 404 }
      );
    const body = (await request.json().catch(() => null)) as {
      action?: 'cancel' | 'reschedule';
      date?: string;
      start?: string;
    } | null;
    if (!body || !['cancel', 'reschedule'].includes(body.action || '')) {
      return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
    }
    if (body.action === 'reschedule') {
      if (!body.date || !/^\d{4}-\d{2}-\d{2}$/.test(body.date) || !body.start) {
        return NextResponse.json(
          { error: 'Novo horário inválido.' },
          { status: 400 }
        );
      }
      const bookingType = await loadPublicBookingType(
        admin,
        reservation.booking_type_id
      );
      if (!bookingType)
        return NextResponse.json(
          { error: 'Agenda indisponível.' },
          { status: 409 }
        );
      const slots = await bookingAvailability({
        db: admin,
        bookingType,
        date: body.date,
        excludeAppointmentId: reservation.appointment_id,
      });
      if (!slots.some((slot) => slot.start === body.start)) {
        return NextResponse.json(
          { error: 'Horário não está mais disponível.' },
          { status: 409 }
        );
      }
    }
    const { data, error } = await admin.rpc(
      'manage_public_booking_reservation',
      {
        target_reservation_id: reservation.id,
        target_manage_nonce_hash: hashTokenSecret(payload.nonce),
        target_action: body.action,
        target_starts_at: body.action === 'reschedule' ? body.start : null,
      }
    );
    if (error) {
      if (error.code === '23P01') {
        return NextResponse.json(
          { error: 'Horário não está mais disponível.' },
          { status: 409 }
        );
      }
      throw error;
    }
    const updated = Array.isArray(data) ? data[0] : data;
    return NextResponse.json({
      reservation: { id: updated.id, status: updated.status },
    });
  } catch (error) {
    console.error(
      '[booking manage] failed',
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { error: 'Não foi possível atualizar a reserva.' },
      { status: 500 }
    );
  }
}
