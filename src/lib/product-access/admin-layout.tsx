import type { ReactNode } from "react";

import { ForbiddenError, UnauthorizedError } from "@/lib/auth/account";
import { requirePlatformAdmin } from "@/lib/auth/platform-admin";
import { LegacyProductUnavailablePage } from "@/lib/product-access/unavailable-page";
import type { LegacyProductModule } from "@/lib/product-access/modules";

interface LegacyProductAdminLayoutProps {
  children: ReactNode;
  module: LegacyProductModule;
}

export async function LegacyProductAdminLayout({
  children,
  module,
}: LegacyProductAdminLayoutProps) {
  try {
    await requirePlatformAdmin();
    return children;
  } catch (error) {
    if (
      error instanceof UnauthorizedError ||
      error instanceof ForbiddenError
    ) {
      return <LegacyProductUnavailablePage module={module} />;
    }

    throw error;
  }
}
