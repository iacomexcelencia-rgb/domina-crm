'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  Globe2,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react';

import { Button } from '@/components/ui/button';

interface BookingType {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  timezone: string;
  bookingWindowDays: number;
  confirmationMessage: string | null;
}

interface Slot {
  start: string;
  end: string;
  label: string;
}

function localDate(offset = 0) {
  const value = new Date();
  value.setDate(value.getDate() + offset);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readableDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  }).format(new Date(`${value}T12:00:00`));
}

function shiftDate(value: string, days: number) {
  const next = new Date(`${value}T12:00:00`);
  next.setDate(next.getDate() + days);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
}

export function PublicBookingPage({ token }: { token: string }) {
  const [bookingType, setBookingType] = useState<BookingType | null>(null);
  const [date, setDate] = useState(localDate());
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    manageUrl: string;
    message: string | null;
  } | null>(null);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    notes: '',
  });
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setSelected(null);
    fetch(`/api/public/booking/${token}?date=${date}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            payload.error || 'Não foi possível carregar a agenda.'
          );
        setBookingType(payload.bookingType);
        setSlots(payload.slots ?? []);
      })
      .catch((cause) => {
        if (cause instanceof DOMException && cause.name === 'AbortError')
          return;
        setError(
          cause instanceof Error ? cause.message : 'Agenda indisponível.'
        );
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [date, token]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/public/booking/${token}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          ...form,
          date,
          start: selected.start,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || 'Não foi possível confirmar.');
      setResult({
        manageUrl: payload.reservation.manageUrl,
        message: payload.confirmationMessage,
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Não foi possível confirmar.'
      );
    } finally {
      setSaving(false);
    }
  }

  if (result) {
    return (
      <BookingShell>
        <div className="mx-auto max-w-xl py-10 text-center sm:py-20">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300">
            <Check className="size-8" />
          </div>
          <p className="mt-6 text-xs font-semibold tracking-[0.24em] text-emerald-800 dark:text-emerald-300 uppercase">
            Agendamento confirmado
          </p>
          <h1 className="font-heading mt-3 text-3xl font-bold sm:text-4xl">
            Está tudo certo.
          </h1>
          <p className="text-muted-foreground mt-4 leading-7">
            {result.message ||
              'Você receberá as orientações combinadas para esta conversa.'}
          </p>
          <Button
            className="mt-8 h-11 px-5"
            render={<a href={result.manageUrl} />}
          >
            Gerenciar agendamento <ArrowRight />
          </Button>
        </div>
      </BookingShell>
    );
  }

  return (
    <BookingShell>
      <div className="grid gap-8 lg:grid-cols-[0.78fr_1.22fr]">
        <aside className="rounded-3xl glass-panel border border-border p-6 sm:p-8">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-800 dark:text-blue-300">
            <CalendarDays className="size-6" />
          </div>
          <p className="mt-8 text-xs font-semibold tracking-[0.22em] text-blue-800 dark:text-blue-300 uppercase">
            DOMINA Agenda
          </p>
          <h1 className="font-heading mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            {bookingType?.name || 'Escolha um horário'}
          </h1>
          {bookingType?.description ? (
            <p className="text-muted-foreground mt-4 leading-7">
              {bookingType.description}
            </p>
          ) : null}
          <div className="mt-8 space-y-4 text-sm">
            <div className="flex items-center gap-3">
              <Clock3 className="size-4 text-amber-800 dark:text-amber-300" />{' '}
              {bookingType?.durationMinutes ?? '—'} minutos
            </div>
            <div className="flex items-center gap-3">
              <Globe2 className="size-4 text-amber-800 dark:text-amber-300" />{' '}
              {bookingType?.timezone ?? 'Fuso local'}
            </div>
            <div className="text-muted-foreground flex items-center gap-3">
              <ShieldCheck className="size-4 text-amber-800 dark:text-amber-300" /> Seus dados ficam
              protegidos
            </div>
          </div>
        </aside>

        <main className="rounded-3xl glass-panel border border-border p-5 shadow-2xl shadow-blue-950/30 sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dia anterior"
              disabled={date <= localDate()}
              onClick={() => setDate((value) => shiftDate(value, -1))}
            >
              <ArrowLeft />
            </Button>
            <div className="text-center">
              <p className="text-muted-foreground text-xs tracking-wider uppercase">
                Data escolhida
              </p>
              <p className="mt-1 font-semibold capitalize">
                {readableDate(date)}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo dia"
              disabled={
                Boolean(bookingType) &&
                date >= localDate(bookingType?.bookingWindowDays ?? 0)
              }
              onClick={() => setDate((value) => shiftDate(value, 1))}
            >
              <ArrowRight />
            </Button>
          </div>

          <div className="mt-6 grid min-h-24 grid-cols-3 gap-2 sm:grid-cols-4">
            {loading ? (
              <div className="text-muted-foreground col-span-full flex items-center justify-center gap-2">
                <LoaderCircle className="size-4 animate-spin" /> Consultando
                agenda...
              </div>
            ) : slots.length ? (
              slots.map((slot) => (
                <button
                  key={slot.start}
                  type="button"
                  onClick={() => setSelected(slot)}
                  className={`rounded-xl border px-3 py-3 text-sm font-semibold transition ${selected?.start === slot.start ? 'border-blue-400 bg-blue-700 text-white shadow-lg shadow-blue-950/30' : 'border-border bg-card hover:border-blue-400/50 hover:bg-blue-500/10'}`}
                >
                  {slot.label}
                </button>
              ))
            ) : (
              <p className="text-muted-foreground col-span-full self-center text-center text-sm">
                Nenhum horário livre neste dia.
              </p>
            )}
          </div>

          {selected ? (
            <form
              className="mt-8 grid gap-4 border-t border-white/10 pt-7"
              onSubmit={submit}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Seu nome"
                  value={form.name}
                  onChange={(name) => setForm({ ...form, name })}
                  required
                />
                <Field
                  label="WhatsApp"
                  value={form.phone}
                  onChange={(phone) => setForm({ ...form, phone })}
                  inputMode="tel"
                  required
                />
              </div>
              <Field
                label="E-mail"
                value={form.email}
                onChange={(email) => setForm({ ...form, email })}
                type="email"
                required
              />
              <label className="grid gap-2 text-sm font-medium">
                Observações (opcional)
                <textarea
                  className="analytics-input min-h-24 resize-y py-3"
                  maxLength={2000}
                  value={form.notes}
                  onChange={(event) =>
                    setForm({ ...form, notes: event.target.value })
                  }
                />
              </label>
              {error ? <p className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
              <Button className="mt-1 h-11" disabled={saving} type="submit">
                {saving ? <LoaderCircle className="animate-spin" /> : <Check />}{' '}
                Confirmar {selected.label}
              </Button>
            </form>
          ) : error ? (
            <p className="mt-6 text-center text-sm text-red-700 dark:text-red-300">{error}</p>
          ) : null}
        </main>
      </div>
    </BookingShell>
  );
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
} & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
>) {
  return (
    <label className="grid gap-2 text-sm font-medium">
      {label}
      <input
        {...props}
        className="analytics-input"
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function BookingShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden glass-canvas text-foreground">
      <div className="pointer-events-none absolute -top-48 left-1/2 size-[34rem] -translate-x-1/2 rounded-full bg-blue-600/20 blur-3xl" />
      <div className="pointer-events-none absolute right-0 bottom-0 size-80 rounded-full bg-amber-400/10 blur-3xl" />
      <div className="relative mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
        <div className="mb-8 flex items-center gap-3 text-sm font-bold tracking-[0.18em] uppercase">
          <span className="flex size-8 items-center justify-center rounded-lg bg-blue-600 text-white">
            D
          </span>{' '}
          DOMINA
        </div>
        {children}
      </div>
    </div>
  );
}
