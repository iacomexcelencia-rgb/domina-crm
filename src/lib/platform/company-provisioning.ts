import type { SupabaseClient } from "@supabase/supabase-js";

export interface CreateCompanyAccountInput {
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  temporaryPassword: string;
  confirmIsolatedAccount: true;
}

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

  return {
    companyName,
    ownerName,
    ownerEmail,
    temporaryPassword: record.temporaryPassword,
    confirmIsolatedAccount: true,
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
