import { NextResponse } from "next/server";

import { requirePlatformAdmin } from "@/lib/auth/platform-admin";
import { ForbiddenError, toErrorResponse } from "@/lib/auth/account";

export const PREVIEW_MODULE_LOCK_MESSAGE =
  "Este módulo está em breve e está liberado somente para administradores globais do DOMINA CRM.";

export function previewModuleForbiddenResponse() {
  return NextResponse.json(
    {
      error: PREVIEW_MODULE_LOCK_MESSAGE,
      code: "preview_module_locked",
    },
    { status: 403 },
  );
}

export async function requirePreviewModuleAccess() {
  try {
    return await requirePlatformAdmin();
  } catch (err) {
    if (err instanceof ForbiddenError) {
      throw new ForbiddenError(PREVIEW_MODULE_LOCK_MESSAGE);
    }
    throw err;
  }
}

export async function enforcePreviewModuleAccess() {
  try {
    await requirePreviewModuleAccess();
    return null;
  } catch (err) {
    return toErrorResponse(err);
  }
}
