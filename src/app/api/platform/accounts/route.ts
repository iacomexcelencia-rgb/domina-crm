import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  CompanyProvisioningError,
  createSupabaseCompanyProvisioningGateway,
  parseCreateCompanyAccountInput,
  provisionCompanyAccount,
} from '@/lib/platform/company-provisioning';
import { isMissingCapabilitiesSchemaError } from '@/lib/product-access/capabilities';
import { isMissingManagedContractsTable } from '@/lib/billing/managed-contract';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { user, admin } = await requirePlatformAdmin();
    const limit = checkRateLimit(
      `platform:accounts:read:${user.id}`,
      RATE_LIMITS.platformRead
    );
    if (!limit.success) return rateLimitResponse(limit);
    const url = new URL(request.url);
    const q = url.searchParams.get('q')?.trim().toLowerCase() ?? '';

    const { data: accounts, error } = await admin
      .from('accounts')
      .select(
        'id, name, owner_user_id, created_at, billing_status, trial_started_at, trial_ends_at, billing_period, subscription_started_at, subscription_ends_at, manual_billing_note, billing_updated_at, max_whatsapp_connections'
      )
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      console.error('[GET /api/platform/accounts] accounts error:', error);
      return NextResponse.json(
        { error: 'Failed to load accounts' },
        { status: 500 }
      );
    }

    const accountIds = (accounts ?? []).map((account) => account.id);
    const ids = accountIds.length
      ? accountIds
      : ['00000000-0000-0000-0000-000000000000'];
    const [profilesResult, productsResult, featuresResult, contractsResult] = await Promise.all([
      admin
        .from('profiles')
        .select('account_id, user_id, full_name, email, account_role')
        .in('account_id', ids),
      admin
        .from('account_product_entitlements')
        .select('account_id, product_code, is_active')
        .in('account_id', ids),
      admin
        .from('account_feature_rollouts')
        .select('account_id, feature_key, is_enabled')
        .in('account_id', ids),
      admin
        .from('managed_service_contracts')
        .select('account_id, monthly_fee_cents, product_name')
        .in('account_id', ids),
    ]);
    if (contractsResult.error && !isMissingManagedContractsTable(contractsResult.error)) {
      throw contractsResult.error;
    }
    const contractByAccount = new Map(
      (contractsResult.data ?? []).map((row) => [row.account_id, row])
    );
    const { data: profiles, error: profilesErr } = profilesResult;

    if (profilesErr) {
      console.error(
        '[GET /api/platform/accounts] profiles error:',
        profilesErr
      );
      return NextResponse.json(
        { error: 'Failed to load account members' },
        { status: 500 }
      );
    }
    const capabilitiesUnavailable =
      isMissingCapabilitiesSchemaError(productsResult.error) ||
      isMissingCapabilitiesSchemaError(featuresResult.error);
    if (
      (productsResult.error &&
        !isMissingCapabilitiesSchemaError(productsResult.error)) ||
      (featuresResult.error &&
        !isMissingCapabilitiesSchemaError(featuresResult.error))
    ) {
      console.error('[GET /api/platform/accounts] capabilities error:', {
        products: productsResult.error,
        features: featuresResult.error,
      });
      return NextResponse.json(
        { error: 'Failed to load account capabilities' },
        { status: 500 }
      );
    }

    const profileByAccount = new Map<string, typeof profiles>();
    for (const profile of profiles ?? []) {
      const rows = profileByAccount.get(profile.account_id) ?? [];
      rows.push(profile);
      profileByAccount.set(profile.account_id, rows);
    }

    const rows = (accounts ?? []).map((account) => {
      const members = profileByAccount.get(account.id) ?? [];
      const owner =
        members.find((member) => member.user_id === account.owner_user_id) ??
        members.find((member) => member.account_role === 'owner') ??
        null;

      return {
        ...account,
        owner_email: owner?.email ?? null,
        owner_name: owner?.full_name ?? null,
        member_count: members.length,
        managed_contract: contractByAccount.get(account.id) ?? null,
        advanced_enabled: (productsResult.data ?? []).some(
          (product) =>
            product.account_id === account.id &&
            product.product_code === 'advanced' &&
            product.is_active === true
        ),
        advanced_features: Object.fromEntries(
          (featuresResult.data ?? [])
            .filter((feature) => feature.account_id === account.id)
            .map((feature) => [
              feature.feature_key,
              feature.is_enabled === true,
            ])
        ),
      };
    });

    const filtered = q
      ? rows.filter((row) =>
          [row.name, row.owner_email, row.owner_name]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(q))
        )
      : rows;

    return NextResponse.json({
      accounts: filtered,
      capabilities_available: !capabilitiesUnavailable,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { user, admin } = await requirePlatformAdmin();
    const limit = checkRateLimit(
      `platform:accounts:create:${user.id}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new CompanyProvisioningError(
        'O corpo da requisição deve ser um JSON válido.',
        400,
        'invalid_json'
      );
    }
    const input = parseCreateCompanyAccountInput(body);
    const account = await provisionCompanyAccount(
      createSupabaseCompanyProvisioningGateway(admin),
      input
    );

    console.info('[POST /api/platform/accounts] company created', {
      actorUserId: user.id,
      accountId: account.id,
      ownerUserId: account.ownerUserId,
    });

    return NextResponse.json({ account }, { status: 201 });
  } catch (err) {
    if (err instanceof CompanyProvisioningError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return toErrorResponse(err);
  }
}
