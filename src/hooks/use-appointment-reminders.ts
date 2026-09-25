'use client';

import { useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';

/**
 * Materializes due appointment reminders while the CRM is open. The database
 * function is idempotent, so focus, visibility and interval refreshes cannot
 * create duplicate notifications for the same appointment.
 */
export function useAppointmentReminders() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user?.id) return;
    const supabase = createClient();

    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void supabase.rpc('refresh_appointment_reminders');
    };

    refresh();
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id]);
}
