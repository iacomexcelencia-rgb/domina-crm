export const LEGACY_PRODUCT_MODULES = {
  broadcasts: {
    label: "Campanhas",
    description:
      "O DOMINA está concentrado na organização comercial, no Radar, nas conversas e nos funis.",
  },
  automations: {
    label: "Automações",
    description:
      "O DOMINA está concentrado na organização comercial, no Radar, nas conversas e nos funis.",
  },
  flows: {
    label: "Fluxos",
    description:
      "O DOMINA está concentrado na organização comercial, no Radar, nas conversas e nos funis.",
  },
  agents: {
    label: "Agentes IA",
    description:
      "A assistência leve para abordagens e rascunhos continua disponível nas áreas operacionais.",
  },
} as const;

export type LegacyProductModule = keyof typeof LEGACY_PRODUCT_MODULES;

export interface LegacyProductUnavailablePayload {
  error: "module_unavailable";
  code: "LEGACY_PRODUCT_DISABLED";
  module: LegacyProductModule;
  label: string;
  message: string;
}

export function isLegacyProductAvailable(
  module: LegacyProductModule,
): false {
  void module;
  return false;
}

export function getLegacyProductUnavailablePayload(
  module: LegacyProductModule,
): LegacyProductUnavailablePayload {
  const product = LEGACY_PRODUCT_MODULES[module];

  return {
    error: "module_unavailable",
    code: "LEGACY_PRODUCT_DISABLED",
    module,
    label: product.label,
    message: `${product.label} não está disponível nesta versão do DOMINA CRM.`,
  };
}

export function legacyProductUnavailableResponse(
  module: LegacyProductModule,
): Response {
  return Response.json(getLegacyProductUnavailablePayload(module), {
    status: 410,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export function createLegacyProductUnavailableHandler(
  module: LegacyProductModule,
) {
  return async function legacyProductUnavailableHandler(): Promise<Response> {
    return legacyProductUnavailableResponse(module);
  };
}
