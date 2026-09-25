'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Cake, CalendarDays, ChevronRight, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  getUpcomingBirthdays,
  type UpcomingBirthday,
} from '@/lib/contacts/birthday';

const WINDOW_DAYS = 30;
const VISIBLE_BIRTHDAYS = 8;

interface BirthdayRow {
  id: string;
  name: string | null;
  phone: string;
  birthday_day: number;
  birthday_month: number;
  birthday_year: number | null;
}

function relativeLabel(daysUntil: number): string {
  if (daysUntil === 0) return 'Hoje';
  if (daysUntil === 1) return 'Amanhã';
  return `Em ${daysUntil} dias`;
}

function dateLabel(item: UpcomingBirthday): string {
  return item.nextDate.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
  });
}

export function BirthdayReminders() {
  const [birthdays, setBirthdays] = useState<UpcomingBirthday[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const db = createClient();
    const { data, error: queryError } = await db
      .from('contacts')
      .select('id, name, phone, birthday_day, birthday_month, birthday_year')
      .not('birthday_day', 'is', null)
      .not('birthday_month', 'is', null);

    if (queryError) {
      console.error('[dashboard] birthdays failed:', queryError);
      setError(true);
      setBirthdays([]);
      return;
    }

    const rows = (data ?? []) as BirthdayRow[];
    setBirthdays(
      getUpcomingBirthdays(
        rows.map((row) => ({
          id: row.id,
          name: row.name,
          phone: row.phone,
          day: row.birthday_day,
          month: row.birthday_month,
          year: row.birthday_year,
        })),
        new Date(),
        WINDOW_DAYS,
      ),
    );
  }, []);

  useEffect(() => {
    // The state changes happen after the Supabase promise resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const todayCount = birthdays?.filter((item) => item.daysUntil === 0).length ?? 0;

  return (
    <section className="border-border nova:rounded-2xl nova:border-border/70 nova:bg-card/75 nova:shadow-[var(--nova-shadow-sm)] overflow-hidden rounded-xl border bg-card">
      <div className="border-border flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
            <Cake className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-foreground font-semibold">Aniversários próximos</h2>
            <p className="text-muted-foreground text-xs">
              Lembretes dos próximos {WINDOW_DAYS} dias
            </p>
          </div>
        </div>
        {todayCount > 0 ? (
          <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {todayCount} {todayCount === 1 ? 'aniversário hoje' : 'aniversários hoje'}
          </span>
        ) : null}
      </div>

      {birthdays === null ? (
        <div className="text-muted-foreground flex min-h-28 items-center justify-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Carregando aniversários...
        </div>
      ) : error ? (
        <div className="text-muted-foreground px-5 py-7 text-sm">
          Não foi possível carregar os lembretes agora.
        </div>
      ) : birthdays.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-6">
          <CalendarDays className="text-muted-foreground size-5" />
          <p className="text-muted-foreground text-sm">
            Nenhum aniversário nos próximos {WINDOW_DAYS} dias.
          </p>
        </div>
      ) : (
        <div className="divide-border divide-y">
          {birthdays.slice(0, VISIBLE_BIRTHDAYS).map((birthday) => (
            <Link
              key={birthday.id}
              href="/contacts"
              className={`group flex min-h-16 items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/45 ${
                birthday.daysUntil === 0 ? 'bg-amber-500/8' : ''
              }`}
            >
              <div className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                birthday.daysUntil === 0
                  ? 'bg-amber-500 text-white'
                  : 'bg-primary/10 text-primary'
              }`}>
                {birthday.nextDate.getDate()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-medium">
                  {birthday.name || birthday.phone || 'Contato sem nome'}
                </p>
                <p className="text-muted-foreground text-xs">
                  {dateLabel(birthday)}
                  {birthday.turningAge !== null
                    ? ` · ${birthday.turningAge} anos`
                    : ' · ano não informado'}
                </p>
              </div>
              <span className={`shrink-0 text-xs font-semibold ${
                birthday.daysUntil === 0
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-muted-foreground'
              }`}>
                {relativeLabel(birthday.daysUntil)}
              </span>
              <ChevronRight className="text-muted-foreground size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
