"use client";

import Link from "next/link";
import { Briefcase, Radio, UserPlus, Zap } from "lucide-react";
import type { ComponentType } from "react";

import { useAuth } from "@/hooks/use-auth";

interface Action {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  tint: string;
  adminOnly?: boolean;
}

const ACTIONS: Action[] = [
  { label: "Novo contato", href: "/contacts", icon: UserPlus, tint: "text-primary" },
  { label: "Novo negócio", href: "/pipelines", icon: Briefcase, tint: "text-blue-400" },
  {
    label: "Nova campanha",
    href: "/broadcasts/new",
    icon: Radio,
    tint: "text-amber-400",
    adminOnly: true,
  },
  {
    label: "Nova automação",
    href: "/automations/new",
    icon: Zap,
    tint: "text-primary",
    adminOnly: true,
  },
];

export function QuickActions() {
  const { isPlatformAdmin } = useAuth();
  const actions = ACTIONS.filter(
    (action) => !action.adminOnly || isPlatformAdmin,
  );

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {actions.map((a) => {
        const Icon = a.icon;
        return (
          <Link
            key={a.href}
            href={a.href}
            className="group flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-border hover:bg-muted/60"
          >
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-lg bg-muted ${a.tint}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <span className="text-sm font-medium text-foreground">
              {a.label}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
