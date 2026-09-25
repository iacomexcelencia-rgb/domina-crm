'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AuthProvider, useAuth } from '@/hooks/use-auth';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { PresenceHeartbeat } from '@/components/presence/presence-heartbeat';
import { BillingRenewalNotice } from '@/components/billing/billing-renewal-notice';
import { useAppointmentReminders } from '@/hooks/use-appointment-reminders';
import { ExperienceProfileSync } from '@/components/layout/experience-profile-sync';
import { MobileNav } from '@/components/layout/mobile-nav';

const CORE_DEV_WARMUP_ROUTES = [
  '/inbox',
  '/contacts',
  '/agenda',
  '/pipelines',
  '/radar',
  '/settings',
  '/notifications',
] as const;

const ADMIN_DEV_WARMUP_ROUTES = [
  '/flows',
  '/broadcasts',
  '/automations',
  '/agents',
] as const;

function DevRouteWarmup() {
  const { capabilities, profileLoading } = useAuth();
  const advancedRoutes = useMemo(
    () =>
      ADMIN_DEV_WARMUP_ROUTES.filter((route) => {
        const feature = route.slice(1) as keyof NonNullable<
          typeof capabilities
        >['features'];
        return capabilities?.features[feature] === true;
      }),
    [capabilities]
  );

  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    if (profileLoading) return;

    const marker =
      advancedRoutes.length > 0
        ? 'domina-crm.dev-routes-warmed.admin.v2'
        : 'domina-crm.dev-routes-warmed.core.v2';
    if (sessionStorage.getItem(marker)) return;
    sessionStorage.setItem(marker, '1');

    let started = false;
    const warmRoutes = async () => {
      const routes = [...CORE_DEV_WARMUP_ROUTES, ...advancedRoutes];
      for (const route of routes) {
        try {
          await fetch(route, {
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { 'x-domina-dev-warmup': '1' },
          });
        } catch {
          // A route failure should not prevent the remaining modules from
          // being prepared. The real navigation will still surface errors.
        }
      }
    };

    const idleId = window.requestIdleCallback(
      () => {
        started = true;
        void warmRoutes();
      },
      { timeout: 2500 }
    );

    return () => {
      if (!started) {
        window.cancelIdleCallback(idleId);
        sessionStorage.removeItem(marker);
      }
    };
  }, [profileLoading, advancedRoutes]);

  return null;
}

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  useAppointmentReminders();

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="bg-background flex h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="border-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
          <p className="text-muted-foreground text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="domina-app-shell bg-background flex h-screen overflow-hidden">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      <ExperienceProfileSync />
      <DevRouteWarmup />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="relative flex flex-1 flex-col overflow-hidden">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        <BillingRenewalNotice />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="domina-main nova:pb-24 nova:lg:pb-8 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="domina-page mx-auto w-full max-w-[1800px]">
            {children}
          </div>
        </main>
        <MobileNav />
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
