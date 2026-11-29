import { describe, expect, it, vi } from "vitest";

import {
  CompanyProvisioningError,
  parseCreateCompanyAccountInput,
  provisionCompanyAccount,
  type CompanyProvisioningGateway,
} from "./company-provisioning";

const validInput = {
  companyName: "JC Distribuidora",
  ownerName: "Carlos Diniz",
  ownerEmail: "CarlosDinizZN@GMAIL.COM",
  temporaryPassword: "123456",
  confirmIsolatedAccount: true,
} as const;

function gateway(
  overrides: Partial<CompanyProvisioningGateway> = {},
): CompanyProvisioningGateway {
  return {
    createUser: vi.fn().mockResolvedValue({ userId: "user-new" }),
    getBootstrapProfile: vi
      .fn()
      .mockResolvedValue({ accountId: "account-new", role: "owner" }),
    renameOwnedAccount: vi
      .fn()
      .mockResolvedValue({ id: "account-new", name: "JC Distribuidora" }),
    activateManagedPlan: vi.fn().mockResolvedValue(undefined),
    deleteOwnedAccount: vi.fn().mockResolvedValue(undefined),
    deleteUser: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("parseCreateCompanyAccountInput", () => {
  it("normalizes names and email without changing the password", () => {
    expect(
      parseCreateCompanyAccountInput({
        ...validInput,
        companyName: "  JC Distribuidora  ",
        ownerEmail: "  CarlosDinizZN@GMAIL.COM ",
      }),
    ).toEqual({
      ...validInput,
      companyName: "JC Distribuidora",
      ownerEmail: "carlosdinizzn@gmail.com",
    });
  });

  it("requires the explicit isolated-account confirmation", () => {
    expect(() =>
      parseCreateCompanyAccountInput({
        ...validInput,
        confirmIsolatedAccount: false,
      }),
    ).toThrowError(CompanyProvisioningError);
  });

  it("rejects malformed email and short password", () => {
    expect(() =>
      parseCreateCompanyAccountInput({ ...validInput, ownerEmail: "carlos" }),
    ).toThrow("Informe um e-mail válido.");
    expect(() =>
      parseCreateCompanyAccountInput({
        ...validInput,
        temporaryPassword: "12345",
      }),
    ).toThrow("entre 6 e 72");
  });
});

describe("provisionCompanyAccount", () => {
  it("activates an Operation 360 contract on the newly provisioned account", async () => {
    const adapter = gateway();
    const input = parseCreateCompanyAccountInput({
      ...validInput,
      plan: "operation_360",
      managedProductName: "  Clube de Negócios  ",
    });
    await provisionCompanyAccount(adapter, input);
    expect(adapter.activateManagedPlan).toHaveBeenCalledWith({
      accountId: "account-new",
      ownerUserId: "user-new",
      productName: "Clube de Negócios",
    });
  });
  it("creates an owner and renames only the account bootstrapped for that user", async () => {
    const adapter = gateway();
    const input = parseCreateCompanyAccountInput(validInput);

    await expect(provisionCompanyAccount(adapter, input)).resolves.toEqual({
      id: "account-new",
      name: "JC Distribuidora",
      ownerUserId: "user-new",
      ownerName: "Carlos Diniz",
      ownerEmail: "carlosdinizzn@gmail.com",
    });
    expect(adapter.renameOwnedAccount).toHaveBeenCalledWith({
      accountId: "account-new",
      ownerUserId: "user-new",
      companyName: "JC Distribuidora",
    });
    expect(adapter.deleteOwnedAccount).not.toHaveBeenCalled();
    expect(adapter.deleteUser).not.toHaveBeenCalled();
  });

  it("removes the newly-created account and user if bootstrap is incomplete", async () => {
    const adapter = gateway({
      getBootstrapProfile: vi.fn().mockResolvedValue(null),
    });

    await expect(
      provisionCompanyAccount(
        adapter,
        parseCreateCompanyAccountInput(validInput),
      ),
    ).rejects.toMatchObject({ code: "bootstrap_incomplete" });
    expect(adapter.deleteOwnedAccount).toHaveBeenCalledWith("user-new");
    expect(adapter.deleteUser).toHaveBeenCalledWith("user-new");
  });

  it("rolls back when the account cannot be finalized", async () => {
    const adapter = gateway({
      renameOwnedAccount: vi
        .fn()
        .mockRejectedValue(
          new CompanyProvisioningError(
            "Não foi possível finalizar a nova empresa.",
            500,
            "account_update_failed",
          ),
        ),
    });

    await expect(
      provisionCompanyAccount(
        adapter,
        parseCreateCompanyAccountInput(validInput),
      ),
    ).rejects.toMatchObject({ code: "account_update_failed" });
    expect(adapter.deleteOwnedAccount).toHaveBeenCalledWith("user-new");
    expect(adapter.deleteUser).toHaveBeenCalledWith("user-new");
  });
});
