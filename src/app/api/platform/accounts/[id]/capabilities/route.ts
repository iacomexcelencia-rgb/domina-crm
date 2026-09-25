import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  ADVANCED_FEATURE_KEYS,
  type AdvancedFeatureKey,
} from '@/lib/product-access/capabilities';
import { loadAccountCapabilities } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

interface Params {
  params: Promise<{ id: string }>;
}

function isFeatureKey(value: string): value is AdvancedFeatureKey {
  return ADVANCED_FEATURE_KEYS.includes(value as AdvancedFeatureKey);
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const { user, admin } = await requirePlatformAdmin();
    const limit = checkRateLimit(
      `platform:capabilities:read:${user.id}`,
      RATE_LIMITS.platformRead
    );
    if (!limit.success) return rateLimitResponse(limit);

    const capabilities = await loadAccountCapabilities(id, admin);
    const { data: events, error } = await admin
      .from('account_capability_events')
      .select(
        'id, actor_user_id, target_type, target_key, previous_value, new_value, reason, created_at'
      )
      .eq('account_id', id)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      console.error('[GET platform capabilities] audit error:', error);
      return NextResponse.json(
        { error: 'Failed to load capability history' },
        { status: 500 }
      );
    }

    return NextResponse.json({ capabilities, events: events ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const { user, admin } = await requirePlatformAdmin();
    const limit = checkRateLimit(
      `platform:capabilities:update:${user.id}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      advancedEnabled?: unknown;
      features?: unknown;
      limits?: unknown;
      reason?: unknown;
    } | null;
    if (!body || typeof body.advancedEnabled !== 'boolean') {
      return NextResponse.json(
        { error: 'advancedEnabled is required' },
        { status: 400 }
      );
    }

    const featurePatch = body.features;
    if (
      featurePatch !== undefined &&
      (!featurePatch ||
        typeof featurePatch !== 'object' ||
        Array.isArray(featurePatch))
    ) {
      return NextResponse.json(
        { error: 'features must be an object' },
        { status: 400 }
      );
    }

    const requestedFeatures = Object.entries(
      (featurePatch ?? {}) as Record<string, unknown>
    );
    for (const [key, value] of requestedFeatures) {
      if (!isFeatureKey(key) || typeof value !== 'boolean') {
        return NextResponse.json(
          { error: `Invalid feature rollout: ${key}` },
          { status: 400 }
        );
      }
      if (value && !body.advancedEnabled) {
        return NextResponse.json(
          { error: 'Advanced must be active before enabling features' },
          { status: 400 }
        );
      }
    }

    const limits =
      body.limits &&
      typeof body.limits === 'object' &&
      !Array.isArray(body.limits)
        ? body.limits
        : {};
    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null;

    const { data: account, error: accountError } = await admin
      .from('accounts')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (accountError) {
      console.error(
        '[PATCH platform capabilities] account error:',
        accountError
      );
      return NextResponse.json(
        { error: 'Failed to load account' },
        { status: 500 }
      );
    }
    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }

    const { error: productError } = await admin.rpc(
      'set_account_product_entitlement',
      {
        target_account_id: id,
        target_product_code: 'advanced',
        target_is_active: body.advancedEnabled,
        target_limits: limits,
        actor_user_id: user.id,
        change_reason: reason,
      }
    );
    if (productError) {
      console.error(
        '[PATCH platform capabilities] product error:',
        productError
      );
      return NextResponse.json(
        { error: 'Failed to update Advanced access' },
        { status: 500 }
      );
    }

    for (const [feature, enabled] of requestedFeatures) {
      const { error: featureError } = await admin.rpc(
        'set_account_feature_rollout',
        {
          target_account_id: id,
          target_feature_key: feature,
          target_is_enabled: enabled,
          target_limits: {},
          actor_user_id: user.id,
          change_reason: reason,
        }
      );
      if (featureError) {
        console.error(
          '[PATCH platform capabilities] feature error:',
          featureError
        );
        return NextResponse.json(
          { error: `Failed to update feature ${feature}` },
          { status: 500 }
        );
      }
    }

    const capabilities = await loadAccountCapabilities(id, admin);
    return NextResponse.json({ capabilities });
  } catch (error) {
    return toErrorResponse(error);
  }
}
