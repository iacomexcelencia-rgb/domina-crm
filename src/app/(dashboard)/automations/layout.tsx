import type { ReactNode } from "react";

import { LegacyProductAdminLayout } from "@/lib/product-access/admin-layout";

export default function AutomationsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <LegacyProductAdminLayout module="automations">
      {children}
    </LegacyProductAdminLayout>
  );
}
