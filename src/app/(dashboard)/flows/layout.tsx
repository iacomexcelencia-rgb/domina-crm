import type { ReactNode } from "react";

import { LegacyProductAdminLayout } from "@/lib/product-access/admin-layout";

export default function FlowsLayout({ children }: { children: ReactNode }) {
  return (
    <LegacyProductAdminLayout module="flows">
      {children}
    </LegacyProductAdminLayout>
  );
}
