import type { Metadata } from 'next';

import { ManageBookingPage } from '@/components/booking/manage-booking-page';

export const metadata: Metadata = {
  title: 'Gerenciar agendamento',
  robots: { index: false, follow: false },
};

export default async function ManageBookingRoute({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ManageBookingPage token={token} />;
}
