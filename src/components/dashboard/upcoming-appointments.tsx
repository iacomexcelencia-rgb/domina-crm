'use client';

import { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { CalendarClock, ChevronRight, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type { Contact, ContactAppointment } from '@/types';

interface UpcomingAppointment extends ContactAppointment {
  contact?: Pick<Contact, 'name' | 'phone'>;
}

export function UpcomingAppointments() {
  const { accountId, user } = useAuth();
  const userId = user?.id;
  const [appointments, setAppointments] = useState<
    UpcomingAppointment[] | null
  >(null);

  const load = useCallback(async () => {
    if (!accountId || !userId) return;
    const supabase = createClient();
    const { data, error } = await supabase
      .from('contact_appointments')
      .select('*')
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .eq('status', 'scheduled')
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(5);

    if (error) {
      setAppointments([]);
      return;
    }

    const rows = (data ?? []) as ContactAppointment[];
    const contactIds = [...new Set(rows.map((row) => row.contact_id))];
    const contactResult = contactIds.length
      ? await supabase
          .from('contacts')
          .select('id, name, phone')
          .in('id', contactIds)
      : { data: [] };
    const contactMap = new Map(
      (
        (contactResult.data ?? []) as Pick<Contact, 'id' | 'name' | 'phone'>[]
      ).map((contact) => [contact.id, contact])
    );
    setAppointments(
      rows.map((row) => ({ ...row, contact: contactMap.get(row.contact_id) }))
    );
  }, [accountId, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="border-border bg-card rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="bg-primary/10 flex size-9 items-center justify-center rounded-lg">
            <CalendarClock className="text-primary size-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">Próximos agendamentos</h2>
            <p className="text-muted-foreground text-xs">
              Seus próximos compromissos comerciais
            </p>
          </div>
        </div>
        <Link
          href="/agenda"
          className="text-primary flex items-center gap-1 text-xs font-medium hover:underline"
        >
          Ver agenda
          <ChevronRight className="size-3.5" />
        </Link>
      </div>

      {appointments === null ? (
        <div className="flex h-20 items-center justify-center">
          <Loader2 className="text-primary size-5 animate-spin" />
        </div>
      ) : appointments.length === 0 ? (
        <div className="border-border text-muted-foreground mt-4 rounded-lg border border-dashed py-5 text-center text-xs">
          Você não tem compromissos futuros.
        </div>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {appointments.map((appointment) => (
            <Link
              key={appointment.id}
              href={`/agenda?appointment=${appointment.id}`}
              className="border-border hover:border-primary/30 hover:bg-primary/5 min-w-0 rounded-lg border p-3 transition"
            >
              <p className="truncate text-xs font-semibold">
                {appointment.contact?.name ||
                  appointment.contact?.phone ||
                  'Contato'}
              </p>
              <p className="text-muted-foreground mt-1 truncate text-[11px]">
                {appointment.title}
              </p>
              <p className="text-primary mt-2 text-[10px] font-medium">
                {format(parseISO(appointment.scheduled_at), 'dd MMM · HH:mm', {
                  locale: ptBR,
                })}
              </p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
