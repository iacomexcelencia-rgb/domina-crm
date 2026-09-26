import { PublicQuotePage } from '@/components/commercial/public-quote-page';

export default async function QuotePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicQuotePage token={token} />;
}
