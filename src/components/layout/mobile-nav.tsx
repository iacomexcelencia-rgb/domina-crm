'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  BarChart3,
  Bot,
  CalendarDays,
  CreditCard,
  FileText,
  GitBranch,
  LayoutDashboard,
  Megaphone,
  Menu,
  MessageSquare,
  PlugZap,
  Radar,
  Settings,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';

import { hasManagedScheduling } from '@/lib/product-access/capabilities';
import { useAuth } from '@/hooks/use-auth';
import { OFFICIAL_DESIGN } from '@/lib/ui/official-design';
import { cn } from '@/lib/utils';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';

const PRIMARY_ITEMS = [
  { href: '/dashboard', label: 'Painel', icon: LayoutDashboard },
  { href: '/inbox', label: 'Conversas', icon: MessageSquare },
  { href: '/pipelines', label: 'Funis', icon: GitBranch },
  { href: '/agenda', label: 'Agenda', icon: CalendarDays },
] as const;

const MORE_ITEMS = [
  { href: '/contacts', label: 'Contatos', icon: Users },
  { href: '/notifications', label: 'Notificações', icon: Bell },
  { href: '/radar', label: 'Radar', icon: Radar },
  { href: '/billing', label: 'Assinatura', icon: CreditCard },
  { href: '/settings', label: 'Configurações', icon: Settings },
] as const;

const ADMIN_ITEMS = [
  {
    href: '/analytics',
    label: 'Analytics',
    icon: BarChart3,
    feature: 'advanced_analytics',
  },
  {
    href: '/broadcasts',
    label: 'Campanhas',
    icon: Megaphone,
    feature: 'broadcasts',
  },
  {
    href: '/automations',
    label: 'Automações',
    icon: Zap,
    feature: 'automations',
  },
  { href: '/flows', label: 'Fluxos', icon: Workflow, feature: 'flows' },
  { href: '/agents', label: 'Agentes IA', icon: Bot, feature: 'agents' },
  {
    href: '/integrations',
    label: 'Google',
    icon: PlugZap,
    feature: 'google_integrations',
  },
  {
    href: '/commercial',
    label: 'Propostas',
    icon: FileText,
    feature: 'commercial_proposals',
  },
] as const;

function isRouteActive(pathname: string, href: string) {
  return (
    pathname === href || (href !== '/dashboard' && pathname.startsWith(href))
  );
}

export function MobileNav() {
  const pathname = usePathname();
  const { hasAdvancedFeature, capabilities, accountId, account } = useAuth();
  const designPilot = OFFICIAL_DESIGN;
  const advancedItems = ADMIN_ITEMS.filter((item) =>
    hasAdvancedFeature(item.feature) || (item.href === '/broadcasts' && hasManagedScheduling(accountId, capabilities))
  );
  const moreItems = [...MORE_ITEMS, ...advancedItems].filter(
    (item) => item.href !== '/billing' || account?.self_service_billing
  );
  const moreActive = moreItems.some((item) =>
    isRouteActive(pathname, item.href)
  );

  return (
    <nav
      aria-label="Navegação móvel"
      className={cn(
        'domina-mobile-nav fixed inset-x-3 bottom-3 z-40 min-h-16 items-center justify-around rounded-2xl border border-white/10 bg-[oklch(0.16_0.055_262/0.92)] px-1.5 py-1.5 text-white shadow-[0_22px_55px_-22px_oklch(0.08_0.05_262/0.85)] backdrop-blur-2xl',
        designPilot ? 'flex xl:hidden' : 'hidden'
      )}
    >
      {PRIMARY_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isRouteActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex min-h-12 min-w-14 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-medium transition-all',
              active
                ? 'bg-white/12 text-white shadow-inner'
                : 'text-white/55 hover:bg-white/7 hover:text-white'
            )}
          >
            <Icon className="size-4.5" />
            <span>{item.label}</span>
            {active ? (
              <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-[oklch(0.78_0.14_82)]" />
            ) : null}
          </Link>
        );
      })}

      <Sheet>
        <SheetTrigger
          aria-label="Abrir mais opções"
          className={cn(
            'relative flex min-h-12 min-w-14 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-medium transition-all',
            moreActive
              ? 'bg-white/12 text-white shadow-inner'
              : 'text-white/55 hover:bg-white/7 hover:text-white'
          )}
        >
          <Menu className="size-4.5" />
          <span>Mais</span>
          {moreActive ? (
            <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-[oklch(0.78_0.14_82)]" />
          ) : null}
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="bg-popover/96 rounded-t-3xl border-white/10 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        >
          <SheetHeader>
            <SheetTitle className="font-heading text-lg font-semibold">
              Mais áreas
            </SheetTitle>
            <SheetDescription>
              Acesse todos os módulos do DOMINA.
            </SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-2 px-4 pb-4">
            {moreItems.map((item) => {
              const Icon = item.icon;
              const active = isRouteActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex min-h-14 items-center gap-3 rounded-2xl border px-3 text-sm font-medium transition-colors',
                    active
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  )}
                >
                  <span className="bg-muted flex size-9 items-center justify-center rounded-xl">
                    <Icon className="size-4" />
                  </span>
                  {item.href === '/broadcasts' && hasManagedScheduling(accountId, capabilities) ? 'Mensagens agendadas' : item.label}
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
