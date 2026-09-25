'use client';

import Link from 'next/link';
import { Briefcase, CalendarPlus, UserPlus } from 'lucide-react';
import type { ComponentType } from 'react';

interface Action {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  tint: string;
}

const ACTIONS: Action[] = [
  {
    label: 'Novo contato',
    href: '/contacts',
    icon: UserPlus,
    tint: 'text-primary',
  },
  {
    label: 'Novo negócio',
    href: '/pipelines',
    icon: Briefcase,
    tint: 'text-blue-400',
  },
  {
    label: 'Novo agendamento',
    href: '/agenda',
    icon: CalendarPlus,
    tint: 'text-amber-500',
  },
];

export function QuickActions() {
  return (
    <div className="quick-actions nova:gap-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {ACTIONS.map((a) => {
        const Icon = a.icon;
        return (
          <Link
            key={a.href}
            href={a.href}
            className="group border-border bg-card hover:border-border hover:bg-muted/60 nova:min-h-16 nova:rounded-2xl nova:border-white/10 nova:bg-card/78 nova:px-5 nova:shadow-[0_18px_45px_-38px_var(--nova-shadow)] nova:backdrop-blur-xl nova:hover:-translate-y-0.5 nova:hover:border-primary/25 nova:hover:bg-card flex items-center gap-3 rounded-xl border px-4 py-3 transition-all"
          >
            <div
              className={`bg-muted nova:size-10 nova:rounded-xl nova:bg-primary/10 flex h-9 w-9 items-center justify-center rounded-lg transition-transform group-hover:scale-105 ${a.tint}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <span className="text-foreground text-sm font-medium">
              {a.label}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
