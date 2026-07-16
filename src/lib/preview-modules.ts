import { Bot, Radio, Workflow, Zap, type LucideIcon } from "lucide-react";

export type PreviewModuleKey = "broadcasts" | "automations" | "flows" | "agents";

export interface PreviewModuleInfo {
  key: PreviewModuleKey;
  href: string;
  label: string;
  shortLabel: string;
  description: string;
  icon: LucideIcon;
}

export const PREVIEW_MODULES: Record<PreviewModuleKey, PreviewModuleInfo> = {
  broadcasts: {
    key: "broadcasts",
    href: "/broadcasts",
    label: "Campanhas",
    shortLabel: "Campanhas",
    description:
      "Envios em massa, modelos oficiais e relatórios de campanha entram depois da primeira fase de operação.",
    icon: Radio,
  },
  automations: {
    key: "automations",
    href: "/automations",
    label: "Automações",
    shortLabel: "Automações",
    description:
      "Fluxos automáticos de resposta e follow-up serão liberados após a validação operacional inicial.",
    icon: Zap,
  },
  flows: {
    key: "flows",
    href: "/flows",
    label: "Fluxos",
    shortLabel: "Fluxos",
    description:
      "Menus, botões e jornadas ramificadas de WhatsApp estão reservados para uma próxima etapa do DOMINA CRM.",
    icon: Workflow,
  },
  agents: {
    key: "agents",
    href: "/agents",
    label: "Agentes IA",
    shortLabel: "Agentes IA",
    description:
      "Agentes, playground e base de conhecimento de IA ficarão em pré-lançamento até a equipe estar pronta para usar.",
    icon: Bot,
  },
};

export const PREVIEW_MODULE_KEYS = Object.keys(
  PREVIEW_MODULES,
) as PreviewModuleKey[];

export function getPreviewModuleByHref(href: string) {
  return PREVIEW_MODULE_KEYS.map((key) => PREVIEW_MODULES[key]).find(
    (module) => href === module.href || href.startsWith(`${module.href}/`),
  );
}
