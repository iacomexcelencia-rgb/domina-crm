import type { SupabaseClient } from "@supabase/supabase-js";
import { OPERATION_360 } from "@/lib/billing/managed-contract";
import { isMissingCapabilitiesSchemaError } from "@/lib/product-access/capabilities";

export type CreateCompanyAccountInput = {
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  temporaryPassword: string;
  confirmIsolatedAccount: true;
} & (
  | { plan?: undefined; managedProductName?: undefined }
  | { plan: typeof OPERATION_360.code; managedProductName: string }
);

export interface ProvisionedCompanyAccount {
  id: string;
  name: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
}

export class CompanyProvisioningError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 500,
    readonly code: string,
  ) {
    super(message);
    this.name = "CompanyProvisioningError";
  }
}

export interface CompanyProvisioningGateway {
  createUser(input: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<{ userId: string }>;
  getBootstrapProfile(
    userId: string,
  ): Promise<{ accountId: string; role: string } | null>;
  renameOwnedAccount(input: {
    accountId: string;
    ownerUserId: string;
    companyName: string;
  }): Promise<{ id: string; name: string }>;
  activateManagedPlan(input: {
    accountId: string;
    ownerUserId: string;
    productName: string;
  }): Promise<void>;
  deleteOwnedAccount(ownerUserId: string): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}

function requireText(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
) {
  if (typeof value !== "string") {
    throw new CompanyProvisioningError(
      `${label} é obrigatório.`,
      400,
      "invalid_input",
    );
  }

  const normalized = value.trim();
  if (normalized.length < minimum || normalized.length > maximum) {
    throw new CompanyProvisioningError(
      `${label} deve ter entre ${minimum} e ${maximum} caracteres.`,
      400,
      "invalid_input",
    );
  }
  return normalized;
}

export function parseCreateCompanyAccountInput(
  body: unknown,
): CreateCompanyAccountInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new CompanyProvisioningError(
      "Dados inválidos.",
      400,
      "invalid_input",
    );
  }

  const record = body as Record<string, unknown>;
  const companyName = requireText(
    record.companyName,
    "Nome da empresa",
    2,
    120,
  );
  const ownerName = requireText(
    record.ownerName,
    "Nome do proprietário",
    2,
    120,
  );
  const ownerEmail = requireText(
    record.ownerEmail,
    "E-mail",
    5,
    254,
  ).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    throw new CompanyProvisioningError(
      "Informe um e-mail válido.",
      400,
      "invalid_email",
    );
  }

  if (typeof record.temporaryPassword !== "string") {
    throw new CompanyProvisioningError(
      "A senha temporária é obrigatória.",
      400,
      "invalid_password",
    );
  }
  if (
    record.temporaryPassword.length < 6 ||
    record.temporaryPassword.length > 72
  ) {
    throw new CompanyProvisioningError(
      "A senha temporária deve ter entre 6 e 72 caracteres.",
      400,
      "invalid_password",
    );
  }

  if (record.confirmIsolatedAccount !== true) {
    throw new CompanyProvisioningError(
      "Confirme que esta será uma empresa nova e isolada.",
      400,
      "isolation_not_confirmed",
    );
  }

  const plan = record.plan ?? "standard";
  if (plan !== "standard" && plan !== OPERATION_360.code) {
    throw new CompanyProvisioningError("Plano inválido.", 400, "invalid_plan");
  }

  const company = {
    companyName,
    ownerName,
    ownerEmail,
    temporaryPassword: record.temporaryPassword,
    confirmIsolatedAccount: true as const,
  };
  if (plan !== OPERATION_360.code) return company;
  return {
    ...company,
    plan,
    managedProductName: requireText(
      record.managedProductName,
      "Produto da empresa",
      2,
      120,
    ),
  };
}

function isDuplicateUserError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    message?: string;
    code?: string;
    status?: number;
  };
  const message = candidate.message?.toLowerCase() ?? "";
  return (
    candidate.status === 422 ||
    candidate.code === "email_exists" ||
    message.includes("already") ||
    message.includes("registered") ||
    message.includes("exists")
  );
}

export function createSupabaseCompanyProvisioningGateway(
  admin: SupabaseClient,
): CompanyProvisioningGateway {
  return {
    async createUser({ email, password, fullName }) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (error) {
        if (isDuplicateUserError(error)) {
          throw new CompanyProvisioningError(
            "Já existe um usuário com este e-mail.",
            409,
            "email_already_exists",
          );
        }
        console.error("[company-provisioning] create user error:", error);
        throw new CompanyProvisioningError(
          "Não foi possível criar o acesso do proprietário.",
          500,
          "auth_create_failed",
        );
      }
      if (!data.user) {
        throw new CompanyProvisioningError(
          "O Supabase não retornou o usuário criado.",
          500,
          "auth_create_failed",
        );
      }
      return { userId: data.user.id };
    },

    async getBootstrapProfile(userId) {
      const { data, error } = await admin
        .from("profiles")
        .select("account_id, account_role")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) {
        console.error("[company-provisioning] profile lookup error:", error);
        throw new CompanyProvisioningError(
          "Não foi possível confirmar a empresa isolada.",
          500,
          "bootstrap_lookup_failed",
        );
      }
      if (!data?.account_id) return null;
      return { accountId: data.account_id, role: data.account_role };
    },

    async renameOwnedAccount({ accountId, ownerUserId, companyName }) {
      const { data, error } = await admin
        .from("accounts")
        .update({ name: companyName })
        .eq("id", accountId)
        .eq("owner_user_id", ownerUserId)
        .select("id, name")
        .maybeSingle();

      if (error || !data) {
        console.error("[company-provisioning] account update error:", error);
        throw new CompanyProvisioningError(
          "Não foi possível finalizar a nova empresa.",
          500,
          "account_update_failed",
        );
      }
      return data;
    },

    async deleteOwnedAccount(ownerUserId) {
      const { error } = await admin
        .from("accounts")
        .delete()
        .eq("owner_user_id", ownerUserId);
      if (error) throw error;
    },

    async activateManagedPlan({ accountId, ownerUserId, productName }) {
      async function apply(
        label: string,
        query: PromiseLike<{ error: { code?: string; message: string } | null }>,
        optionalCapabilitiesSchema = false,
      ) {
        const { error } = await query;
        if (!error || (optionalCapabilitiesSchema && isMissingCapabilitiesSchemaError(error))) return;
        console.error("[company-provisioning] managed plan:", label, error);
        throw new CompanyProvisioningError(
          "Não foi possível ativar a Operação 360.",
          500,
          "managed_plan_activation_failed",
        );
      }

      await apply("contract", admin.from("managed_service_contracts").insert({
        account_id: accountId,
        monthly_fee_cents: OPERATION_360.monthlyFeeCents,
        product_name: productName,
      }));
      await apply("product", admin.from("account_product_entitlements").upsert({
        account_id: accountId,
        product_code: "advanced",
        is_active: true,
        limits: { managed_scheduling: true, mirror_only: true },
        updated_by: ownerUserId,
      }, { onConflict: "account_id,product_code" }), true);
      await apply("agent", admin.from("account_feature_rollouts").upsert({
        account_id: accountId,
        feature_key: "agents",
        is_enabled: true,
        updated_by: ownerUserId,
      }, { onConflict: "account_id,feature_key" }), true);
      await apply("account", admin.from("accounts").update({
        billing_status: "active",
        billing_period: "monthly",
        subscription_started_at: new Date().toISOString(),
        subscription_ends_at: null,
        plan_code: "complete",
        lead_intake_enabled: true,
        mirror_send_enabled: true,
      }).eq("id", accountId).eq("owner_user_id", ownerUserId).select("id").single());
    },

    async deleteUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
    },
  };
}

async function rollbackNewUser(
  gateway: CompanyProvisioningGateway,
  userId: string,
) {
  try {
    await gateway.deleteOwnedAccount(userId);
  } catch (error) {
    console.error("[company-provisioning] rollback account error:", error);
  }
  try {
    await gateway.deleteUser(userId);
  } catch (error) {
    console.error("[company-provisioning] rollback user error:", error);
  }
}

export async function provisionCompanyAccount(
  gateway: CompanyProvisioningGateway,
  input: CreateCompanyAccountInput,
): Promise<ProvisionedCompanyAccount> {
  const { userId } = await gateway.createUser({
    email: input.ownerEmail,
    password: input.temporaryPassword,
    fullName: input.ownerName,
  });

  try {
    const profile = await gateway.getBootstrapProfile(userId);
    if (!profile || profile.role !== "owner") {
      throw new CompanyProvisioningError(
        "O cadastro não gerou um proprietário isolado corretamente.",
        500,
        "bootstrap_incomplete",
      );
    }

    const account = await gateway.renameOwnedAccount({
      accountId: profile.accountId,
      ownerUserId: userId,
      companyName: input.companyName,
    });

    if (input.plan === OPERATION_360.code) {
      await gateway.activateManagedPlan({
        accountId: account.id,
        ownerUserId: userId,
        productName: input.managedProductName,
      });
    }

    return {
      id: account.id,
      name: account.name,
      ownerUserId: userId,
      ownerName: input.ownerName,
      ownerEmail: input.ownerEmail,
    };
  } catch (error) {
    await rollbackNewUser(gateway, userId);
    throw error;
  }
}
