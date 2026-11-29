'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, LoaderCircle, RotateCcw, X } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface ManageData {
  reservation: {
    id: string;
    status: string;
    guestName: string;
    guestEmail: string;
    appointment: {
      scheduled_at: string;
      ends_at: string;
      timezone: string;
    } | null;
  };
  bookingType: {
    name: string;
    durationMinutes: number;
    timezone: string;
    bookingWindowDays: number;
  } | null;
  slots?: Array<{ start: string; end: string; label: string }>;
}

function localDate() {
  const value = new Date();
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function ManageBookingPage({ token }: { token: string }) {
  const [data, setData] = useState<ManageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [rescheduling, setRescheduling] = useState(false);
  const [date, setDate] = useState(localDate());
  const [slots, setSlots] = useState<ManageData['slots']>([]);
  const [selectedStart, setSelectedStart] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/public/booking/manage/${token}`);
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || 'Reserva não encontrada.');
      setData(payload);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Reserva não encontrada.'
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function cancel() {
    if (!window.confirm('Deseja realmente cancelar este agendamento?')) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/public/booking/manage/${token}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || 'Não foi possível cancelar.');
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Não foi possível cancelar.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function loadSlots(value: string) {
    setDate(value);
    setSelectedStart('');
    setSaving(true);
    setError('');
    try {
      const response = await fetch(
        `/api/public/booking/manage/${token}?date=${encodeURIComponent(value)}`
      );
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          payload.error || 'Não foi possível consultar a agenda.'
        );
      setSlots(payload.slots ?? []);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Não foi possível consultar a agenda.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function reschedule() {
    if (!selectedStart) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/public/booking/manage/${token}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'reschedule',
          date,
          start: selectedStart,
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || 'Não foi possível reagendar.');
      setRescheduling(false);
      setSlots([]);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Não foi possível reagendar.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden glass-canvas px-4 py-12 text-foreground">
      <div className="pointer-events-none absolute top-0 left-1/2 size-[34rem] -translate-x-1/2 rounded-full bg-blue-600/20 blur-3xl" />
      <main className="relative w-full max-w-xl rounded-3xl glass-panel border border-border p-6 shadow-2xl sm:p-9">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-800 dark:text-blue-300">
          <CalendarClock />
        </div>
        <p className="mt-6 text-xs font-semibold tracking-[0.22em] text-blue-800 dark:text-blue-300 uppercase">
          DOMINA Agenda
        </p>
        <h1 className="font-heading mt-2 text-3xl font-bold">
          Gerencie sua reserva
        </h1>
        {loading ? (
          <p className="text-muted-foreground mt-8 flex items-center gap-2">
            <LoaderCircle className="size-4 animate-spin" /> Carregando...
          </p>
        ) : error && !data ? (
          <p className="mt-6 text-red-700 dark:text-red-300">{error}</p>
        ) : data ? (
          <div className="mt-8 space-y-6">
            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold">{data.bookingType?.name}</p>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {data.reservation.guestName} · {data.reservation.guestEmail}
                  </p>
                </div>
                <Status status={data.reservation.status} />
              </div>
              {data.reservation.appointment ? (
                <p className="mt-5 text-sm">
                  {new Intl.DateTimeFormat('pt-BR', {
                    dateStyle: 'full',
                    timeStyle: 'short',
                    timeZone: data.bookingType?.timezone,
                  }).format(
                    new Date(data.reservation.appointment.scheduled_at)
                  )}
                </p>
              ) : null}
            </div>
            {['confirmed', 'rescheduled'].includes(data.reservation.status) ? (
              <div className="grid gap-3">
                {rescheduling ? (
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <label className="grid gap-2 text-sm font-medium">
                      Nova data
                      <input
                        type="date"
                        min={localDate()}
                        className="analytics-input"
                        value={date}
                        onChange={(event) => void loadSlots(event.target.value)}
                      />
                    </label>
                    <div className="mt-4 grid grid-cols-3 gap-2">
                      {saving ? (
                        <p className="text-muted-foreground col-span-full text-sm">
                          Consultando...
                        </p>
                      ) : slots?.length ? (
                        slots.map((slot) => (
                          <button
                            key={slot.start}
                            type="button"
                            onClick={() => setSelectedStart(slot.start)}
                            className={`rounded-lg border px-2 py-2 text-sm ${selectedStart === slot.start ? 'border-blue-400 bg-blue-700 text-white' : 'border-border bg-card'}`}
                          >
                            {slot.label}
                          </button>
                        ))
                      ) : (
                        <p className="text-muted-foreground col-span-full text-sm">
                          Escolha a data para consultar os horários.
                        </p>
                      )}
                    </div>
                    <div className="mt-4 flex gap-2">
                      <Button
                        variant="outline"
                        className="flex-1"
                        onClick={() => setRescheduling(false)}
                      >
                        Voltar
                      </Button>
                      <Button
                        className="flex-1"
                        disabled={!selectedStart || saving}
                        onClick={reschedule}
                      >
                        <Check /> Confirmar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    className="h-11 w-full"
                    variant="outline"
                    disabled={saving}
                    onClick={() => {
                      setRescheduling(true);
                      void loadSlots(date);
                    }}
                  >
                    <RotateCcw /> Reagendar
                  </Button>
                )}
                <Button
                  className="h-11 w-full"
                  variant="destructive"
                  disabled={saving}
                  onClick={cancel}
                >
                  {saving ? <LoaderCircle className="animate-spin" /> : <X />}{' '}
                  Cancelar agendamento
                </Button>
              </div>
            ) : (
              <p className="text-muted-foreground text-center text-sm">
                Este agendamento não está mais ativo.
              </p>
            )}
            {error ? <p className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}

function Status({ status }: { status: string }) {
  const active = status === 'confirmed' || status === 'rescheduled';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${active ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}
    >
      {active ? <Check className="size-3" /> : <RotateCcw className="size-3" />}
      {status === 'rescheduled'
        ? 'Reagendado'
        : active
          ? 'Confirmado'
          : 'Cancelado'}
    </span>
  );
}
