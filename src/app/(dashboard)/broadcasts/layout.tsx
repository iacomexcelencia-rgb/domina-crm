import type { ReactNode } from "react";

import { LegacyProductAdminLayout } from "@/lib/product-access/admin-layout";

export default function BroadcastsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <LegacyProductAdminLayout module="broadcasts">
      {children}
    </LegacyProductAdminLayout>
  );
}
