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
    const { data: profiles, error: profilesErr } = await admin
      .from('profiles')
      .select('account_id, user_id, full_name, email, account_role')
      .in(
        'account_id',
        accountIds.length
          ? accountIds
          : ['00000000-0000-0000-0000-000000000000']
      );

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
      };
    });

    const filtered = q
      ? rows.filter((row) =>
          [row.name, row.owner_email, row.owner_name]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(q))
        )
      : rows;

    return NextResponse.json({ accounts: filtered });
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
