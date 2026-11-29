'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { hasManagedScheduling } from '@/lib/product-access/capabilities';
import { useAuth } from '@/hooks/use-auth';
import { OFFICIAL_DESIGN } from '@/lib/ui/official-design';
import { useTotalUnread } from '@/hooks/use-total-unread';
import { useUnreadNotifications } from '@/hooks/use-unread-notifications';
import {
  Bell,
  BarChart3,
  Bot,
  CalendarDays,
  Crown,
  FileText,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Radar,
  Receipt,
  Settings,
  Shield,
  User,
  UserCog,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { AccountRole } from '@/lib/auth/roles';

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; label: string; className: string }
> = {
  owner: {
    icon: Crown,
    label: 'Proprietário',
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  admin: {
    icon: Shield,
    label: 'Admin',
    // Primary-tinted: significant but not as scarce as owner.
    className: 'border-primary/40 bg-primary/10 text-primary',
  },
  agent: {
    icon: UserCog,
    label: 'Agente',
    // Neutral slate: the operational default.
    className: 'border-border bg-muted text-foreground',
  },
  viewer: {
    icon: User,
    label: 'Leitor',
    // Muted slate: read-only role; visually quieter than agent.
    className: 'border-border bg-card text-muted-foreground',
  },
};
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { AdvancedFeatureKey } from '@/lib/product-access/capabilities';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  feature?: AdvancedFeatureKey;
}

const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Painel', icon: LayoutDashboard },
  { href: '/inbox', label: 'Conversas', icon: MessageSquare },
  { href: '/notifications', label: 'Notificacoes', icon: Bell },
  { href: '/contacts', label: 'Contatos', icon: Users },
  { href: '/agenda', label: 'Agenda', icon: CalendarDays },
  { href: '/radar', label: 'Radar', icon: Radar },
  { href: '/pipelines', label: 'Funis', icon: GitBranch },
];

const advancedNavItems: NavItem[] = [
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
];

const bottomNavItems = [
  { href: '/billing', label: 'Assinatura', icon: Receipt },
  { href: '/settings', label: 'Configuracoes', icon: Settings },
];

const SIDEBAR_COLLAPSED_KEY = 'domina-crm.sidebar-collapsed';

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
}

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const {
    profile,
    profileLoading,
    capabilities,
    account,
    accountId,
    accountRole,
    isPlatformAdmin,
    hasAdvancedFeature,
    signOut,
  } = useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  const [collapsed, setCollapsed] = useState(false);
  const designPilot = OFFICIAL_DESIGN;
  const visibleAdvancedNavItems = advancedNavItems.filter(
    (item) => item.feature && (hasAdvancedFeature(item.feature) ||
      (item.href === '/broadcasts' && hasManagedScheduling(accountId, capabilities)))
  );

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true');
    } catch {
      // Keep the expanded navigation when storage is unavailable.
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // The current session still reflects the user's choice.
      }
      return next;
    });
  };
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading && !!account?.name && account.name !== profile?.full_name;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label="Close menu"
        onClick={onClose}
        className={cn(
          'bg-background/70 fixed inset-0 z-30 backdrop-blur-sm transition-opacity',
          designPilot ? 'xl:hidden' : 'lg:hidden',
          open
            ? 'pointer-events-auto opacity-100'
            : 'pointer-events-none opacity-0'
        )}
      />

      <aside
        data-collapsed={collapsed}
        data-open={open}
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          'border-border bg-card fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r',
          'transition-transform duration-200 ease-out will-change-transform',
          open ? 'translate-x-0' : '-translate-x-full',
          // Desktop: static, always visible — reset all the mobile framing.
          'domina-sidebar group/sidebar',
          designPilot
            ? 'xl:static xl:z-0 xl:w-60 xl:translate-x-0 xl:transition-none'
            : 'lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none',
          'nova:hidden nova:border-white/8 nova:bg-[oklch(0.145_0.06_263)] nova:text-white nova:shadow-[18px_0_60px_-35px_oklch(0.07_0.06_260/0.9)]',
          designPilot
            ? 'nova:xl:flex nova:xl:w-60 nova:xl:transition-[width] nova:xl:duration-200'
            : 'nova:lg:flex nova:lg:w-68 nova:lg:transition-[width] nova:lg:duration-300',
          collapsed && (designPilot ? 'nova:xl:w-21' : 'nova:lg:w-21')
        )}
        aria-label="Primary"
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="border-border nova:border-white/8 nova:group-data-[collapsed=true]/sidebar:px-2 relative flex h-20 shrink-0 items-center justify-between gap-2 border-b px-4 lg:justify-center lg:px-2">
          <Link
            href="/dashboard"
            className="flex min-w-0 items-center lg:mx-auto"
            aria-label="Ir para o painel do DOMINA CRM"
          >
            <span className="nova:group-data-[collapsed=true]/sidebar:w-12 flex h-20 w-40 items-center justify-center overflow-hidden">
              <Image
                src="/brand/domina-crm.png"
                alt="DOMINA CRM"
                width={500}
                height={500}
                priority
                className="nova:brightness-0 nova:invert nova:group-data-[collapsed=true]/sidebar:w-16 h-auto w-36 shrink-0 translate-y-1 object-contain transition-all"
              />
            </span>
            <span className="sr-only">DOMINA CRM</span>
          </Link>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={
              collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'
            }
            title={collapsed ? 'Expandir menu' : 'Recolher menu'}
            className={cn('absolute top-24 -right-3 z-10 hidden size-7 items-center justify-center rounded-full border border-white/10 bg-[oklch(0.19_0.06_263)] text-white/65 shadow-lg transition-colors hover:text-white', designPilot ? 'nova:xl:flex' : 'nova:lg:flex')}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-3.5" />
            ) : (
              <PanelLeftClose className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className={cn('text-muted-foreground hover:bg-muted hover:text-foreground flex h-9 w-9 items-center justify-center rounded-md', designPilot ? 'xl:hidden' : 'lg:hidden')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav className="nova:group-data-[collapsed=true]/sidebar:px-2 flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {navItems.map((item) => {
              const isActive =
                pathname === item.href ||
                (item.href !== '/dashboard' && pathname.startsWith(item.href));

              const showUnreadDot =
                item.href === '/inbox' && totalUnread > 0 && !isActive;

              // Unlike the inbox dot, the notifications count stays visible
              // even while the page is active — it reflects unread state
              // (cleared by marking notifications read), not "currently
              // viewing this section".
              const showNotificationBadge =
                item.href === '/notifications' && unreadNotifications > 0;

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      'nova:min-h-11 nova:rounded-xl nova:text-white/62 nova:hover:bg-white/8 nova:hover:text-white flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2',
                      isActive
                        ? 'bg-primary/10 text-primary nova:bg-[linear-gradient(100deg,oklch(0.57_0.235_264/0.26),oklch(0.57_0.235_264/0.08))] nova:text-white nova:shadow-[inset_0_0_0_1px_oklch(0.68_0.19_264/0.16),0_14px_35px_-24px_oklch(0.57_0.235_264)]'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <item.icon className="nova:size-[18px] h-4 w-4 shrink-0" />
                    <span className="sidebar-label flex-1">{item.label}</span>
                    {showUnreadDot && (
                      <span
                        aria-label={`${totalUnread} unread conversation${totalUnread === 1 ? '' : 's'}`}
                        className="relative flex h-2 w-2"
                      >
                        <span className="bg-primary absolute inline-flex h-full w-full animate-ping rounded-full opacity-75" />
                        <span className="bg-primary relative inline-flex h-2 w-2 rounded-full" />
                      </span>
                    )}
                    {showNotificationBadge && (
                      <span
                        aria-label={`${unreadNotifications} notificacao${unreadNotifications === 1 ? '' : 'es'} nao lida${unreadNotifications === 1 ? '' : 's'}`}
                        className="bg-primary text-primary-foreground flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-semibold"
                      >
                        {unreadNotifications > 9 ? '9+' : unreadNotifications}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          {visibleAdvancedNavItems.length > 0 ? (
            <>
              <p className="sidebar-label text-muted-foreground nova:text-white/35 mt-5 mb-2 px-3 text-[10px] font-semibold tracking-[0.16em] uppercase">
                Recursos avançados
              </p>
              <ul className="flex flex-col gap-1">
                {visibleAdvancedNavItems.map((item) => {
                  const isActive =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);

                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'nova:min-h-11 nova:rounded-xl nova:text-white/62 nova:hover:bg-white/8 nova:hover:text-white flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2',
                          isActive
                            ? 'bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                        )}
                      >
                        <item.icon className="h-4 w-4 shrink-0" />
                        <span className="sidebar-label">{item.href === '/broadcasts' && hasManagedScheduling(accountId, capabilities) ? 'Mensagens agendadas' : item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}

          <div className="border-border my-4 border-t" />

          <ul className="flex flex-col gap-1">
            {isPlatformAdmin ? (
              <li>
                <Link
                  href="/admin"
                  aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
                  className={cn(
                    'nova:min-h-11 nova:rounded-xl nova:text-white/62 nova:hover:bg-white/8 nova:hover:text-white flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2',
                    pathname.startsWith('/admin')
                      ? 'bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  <Shield className="h-4 w-4" />
                  <span className="sidebar-label">Admin global</span>
                </Link>
              </li>
            ) : null}
            {bottomNavItems.map((item) => {
              if (item.href === '/billing' && !account?.self_service_billing) return null;
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'nova:min-h-11 nova:rounded-xl nova:text-white/62 nova:hover:bg-white/8 nova:hover:text-white flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2',
                      isActive
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    <span className="sidebar-label">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User section */}
        <div className="sidebar-account border-border nova:border-white/8 shrink-0 border-t p-3">
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {showAccountStrip && account?.name ? (
            <div className="sidebar-account-strip text-muted-foreground mb-2 flex items-center gap-2 px-3 text-xs">
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole
                ? // Always render the chip — owners used to be
                  // invisible here, which made them indistinguishable
                  // from admins at a glance. Now everyone sees their
                  // role (with a colour cue) regardless of tier.
                  (() => {
                    const meta = ROLE_CHIP[accountRole];
                    const Icon = meta.icon;
                    return (
                      <span
                        className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium tracking-wider uppercase ${meta.className}`}
                      >
                        <Icon className="size-3" />
                        {meta.label}
                      </span>
                    );
                  })()
                : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className="hover:bg-muted/60 focus:bg-muted/60 data-popup-open:bg-muted/60 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors focus:outline-none">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? 'Avatar'}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    'U'}
                </AvatarFallback>
              </Avatar>
              <div className="sidebar-user-copy min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-medium">
                  {profile?.full_name ?? 'Usuario'}
                </p>
                <p className="text-muted-foreground truncate text-xs">
                  {profile?.email ?? ''}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="bg-popover text-popover-foreground ring-border min-w-56"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                Perfil
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=whatsapp"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                Configuracoes
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                Sair
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}
