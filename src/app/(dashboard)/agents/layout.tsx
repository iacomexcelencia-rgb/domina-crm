import type { ReactNode } from "react";

import { LegacyProductAdminLayout } from "@/lib/product-access/admin-layout";

export default function AgentsLayout({ children }: { children: ReactNode }) {
  return (
    <LegacyProductAdminLayout module="agents">
      {children}
    </LegacyProductAdminLayout>
  );
}
