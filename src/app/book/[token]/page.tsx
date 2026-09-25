import type { Metadata } from 'next';

import { PublicBookingPage } from '@/components/booking/public-booking-page';

export const metadata: Metadata = {
  title: 'Agendar conversa',
  robots: { index: false, follow: false },
};

export default async function BookPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicBookingPage token={token} />;
}
