import type { ReactNode } from 'react';

import { ForbiddenError, getCurrentAccount, UnauthorizedError } from '@/lib/auth/account';
import { ScheduledMessagesPanel } from '@/components/broadcasts/scheduled-messages-panel';
import { LegacyProductUnavailablePage } from '@/lib/product-access/unavailable-page';
import type { LegacyProductModule } from '@/lib/product-access/modules';
import { loadCallerAccountCapabilities } from '@/lib/product-access/server';

interface LegacyProductAdminLayoutProps {
  children: ReactNode;
  module: LegacyProductModule;
}

export async function LegacyProductAdminLayout({
  children,
  module,
}: LegacyProductAdminLayoutProps) {
  try {
    const context = await getCurrentAccount();
    const capabilities = await loadCallerAccountCapabilities(context);
    if (capabilities.features[module]) return children;
    if (module === 'broadcasts' && capabilities.limits.managed_scheduling === true) {
      return <div className="mx-auto max-w-5xl"><ScheduledMessagesPanel /></div>;
    }
    return <LegacyProductUnavailablePage module={module} />;
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return <LegacyProductUnavailablePage module={module} />;
    }

    throw error;
  }
}
