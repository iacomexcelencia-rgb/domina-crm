'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { createClient } from '@/lib/supabase/client';
import type { User } from '@supabase/supabase-js';
import {
  isBillingPeriod,
  isBillingStatus,
  type BillingAccount,
} from '@/lib/billing/status';
import { DEFAULT_CURRENCY } from '@/lib/currency';
import {
  DEFAULT_UI_EXPERIENCE,
  isUiExperience,
  type UiExperience,
} from '@/lib/themes';
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from '@/lib/auth/roles';
import {
  createBaseCapabilities,
  createLegacyPlatformAdminCapabilities,
  hasAccountFeature,
  isMissingCapabilitiesSchemaError,
  resolveAccountCapabilities,
  type AccountCapabilities,
  type AdvancedFeatureKey,
} from '@/lib/product-access/capabilities';

interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  /**
   * Opted-in beta feature keys for this account. No current feature
   * reads this — Flows was the last user and went to soft-GA in PR
   * #134 — but the column survives for future beta gates.
   */
  beta_features: string[];
  ui_experience: UiExperience;
  account_id: string | null;
  account_role: AccountRole | null;
}

interface AccountSummary extends BillingAccount {
  id: string;
  name: string;
  /** Default deal currency (ISO-4217). NOT NULL DEFAULT 'USD' in the
   *  DB (migration 021); narrowed to DEFAULT_CURRENCY when absent. */
  default_currency: string;
  plan_code: 'trial' | 'essential' | 'complete' | 'lifetime';
  billing_provider: string | null;
  billing_provider_customer_id: string | null;
  billing_provider_subscription_id: string | null;
  billing_cycle_started_at: string | null;
  billing_cycle_ends_at: string | null;
  max_members: number;
  max_whatsapp_connections: number;
  essential_billing_enabled: boolean;
  radar_credits_enabled: boolean;
  lead_intake_enabled: boolean;
  mirror_send_enabled: boolean;
  mirror_send_beta_enabled: boolean;
}

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  /**
   * Session-level loading. Flips to false as soon as we know whether
   * a user is signed in, *without* waiting for the profile row. Use
   * this for chrome (sidebar / header) that can render with just the
   * user object.
   */
  loading: boolean;
  /**
   * Profile-row loading. Stays true until `fetchProfile` settles
   * (success, missing row, or error). Code that branches on
   * `profile.beta_features` MUST gate on this — otherwise it sees the
   * `{ loading: false, profile: null }` window during initial load
   * and may take the "not opted in" branch incorrectly.
   */
  profileLoading: boolean;
  signOut: () => Promise<void>;
  /** Re-fetch the current user's profile row — call after a save from
   *  the settings form so header/sidebar reflect the change without a
   *  full page reload. */
  refreshProfile: () => Promise<void>;
  /** Persist the user's visual experience without changing account data. */
  updateUiExperience: (next: UiExperience) => Promise<boolean>;

  // ----------------------------------------------------------
  // Account-scoped context (added by the account-sharing series)
  //
  // All of these are nullable until `profileLoading` is false.
  // After the profile resolves they're guaranteed to be set,
  // because migration 017 made `account_id` / `account_role`
  // NOT NULL on `profiles`.
  // ----------------------------------------------------------

  /** Account id the current user belongs to. Null while loading. */
  accountId: string | null;
  /** Role within that account. Null while loading. */
  accountRole: AccountRole | null;
  /** Lightweight account meta — id + name + default_currency. Null while loading. */
  account: AccountSummary | null;
  /** Account default deal currency. Falls back to DEFAULT_CURRENCY
   *  while loading or when no account is resolved, so callers can use
   *  it unconditionally. */
  defaultCurrency: string;
  /** True if `accountRole === 'owner'`. */
  isOwner: boolean;
  /** True if `accountRole === 'admin'` (does NOT include owner — use canManageMembers for "admin or above"). */
  isAdmin: boolean;
  /** True if `accountRole === 'agent'`. */
  isAgent: boolean;
  /** True if `accountRole === 'viewer'`. */
  isViewer: boolean;
  /** True if the caller can manage members (admin+). */
  canManageMembers: boolean;
  /** True if the caller can edit account-wide settings (admin+). */
  canEditSettings: boolean;
  /** True if the caller can send messages and edit operational data (agent+). */
  canSendMessages: boolean;
  /** True if the caller is a global DOMINA CRM platform admin. */
  isPlatformAdmin: boolean;
  /** Fail-closed product and per-feature access for the current company. */
  capabilities: AccountCapabilities | null;
  /** True only when Advanced and the requested company rollout are active. */
  hasAdvancedFeature: (feature: AdvancedFeatureKey) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * AuthProvider — wrap this around the dashboard layout.
 * Makes ONE getSession() call for the whole tree instead of one per
 * component, avoiding internal lock contention in the Supabase client.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [capabilities, setCapabilities] = useState<AccountCapabilities | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  // Tracked separately from `loading`. The session settles fast (one
  // local cookie read); the profile fetch crosses the network and
  // settles later. Callers that gate on `profile.*` need to know which
  // window they're in — see the type doc above.
  const [profileLoading, setProfileLoading] = useState(true);

  // Tracks the user ID we've successfully initiated/completed fetching
  // a profile for. This prevents redundant re-fetches and toggling
  // profileLoading back to true on window focus events/token refresh.
  const lastFetchedUserIdRef = useRef<string | null>(null);
  const lastAccountRefreshAtRef = useRef(0);

  // Shared across init, auth-state-change listener, and the exposed
  // refreshProfile() callback. Reads the current session's user id and
  // pulls the matching profile row along with its account summary.
  const fetchProfile = useCallback(async (userId: string) => {
    const supabase = createClient();
    setProfileLoading(true);
    lastFetchedUserIdRef.current = userId;
    try {
      let { data, error } = await supabase
        .from('profiles')
        .select(
          'id, full_name, email, avatar_url, role, beta_features, ui_experience, account_id, account_role'
        )
        .eq('user_id', userId)
        .maybeSingle();

      // Keep authentication usable during a staged rollout where the app
      // reaches an environment before the additive preference migration.
      // Nova stays classic and its selector can remain feature-flagged off;
      // once the column exists the primary query becomes authoritative.
      if (error?.code === '42703') {
        const fallback = await supabase
          .from('profiles')
          .select(
            'id, full_name, email, avatar_url, role, beta_features, account_id, account_role'
          )
          .eq('user_id', userId)
          .maybeSingle();

        data = fallback.data
          ? {
              ...fallback.data,
              ui_experience: DEFAULT_UI_EXPERIENCE,
            }
          : null;
        error = fallback.error;
      }

      if (error) {
        console.error('[AuthProvider] fetchProfile error:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        lastFetchedUserIdRef.current = null;
        return;
      }

      if (data) {
        // Load the account with a plain lookup by id instead of an
        // embedded FK join. The embed (`account:accounts!inner(...)`)
        // forces PostgREST to resolve the profiles.account_id →
        // accounts.id relationship from its schema cache; a stale cache
        // (common right after a migration adds the FK) makes it fail
        // hard with PGRST200 and blanks the whole profile — the user
        // then loses account context everywhere (issue #294). A point
        // lookup by id needs no relationship inference, so the profile
        // (with account_id / account_role) still resolves even if the
        // account name lookup itself can't.
        let accountRow: AccountSummary | null = null;
        let accountCapabilities: AccountCapabilities | null = null;
        let capabilitiesSchemaUnavailable = false;
        let platformAdmin = false;
        if (data.account_id) {
          const [accountResult, productsResult, featuresResult] =
            await Promise.all([
              supabase
                .from('accounts')
                // default_currency added in migration 021; narrowed to the
                // USD fallback below for older schemas where it reads null.
                .select(
                  'id, name, default_currency, billing_status, trial_started_at, trial_ends_at, billing_period, subscription_started_at, subscription_ends_at, manual_billing_note, billing_updated_at, plan_code, billing_provider, billing_provider_customer_id, billing_provider_subscription_id, billing_cycle_started_at, billing_cycle_ends_at, max_members, max_whatsapp_connections, essential_billing_enabled, radar_credits_enabled, lead_intake_enabled, mirror_send_enabled, mirror_send_beta_enabled'
                )
                .eq('id', data.account_id)
                .maybeSingle(),
              supabase
                .from('account_product_entitlements')
                .select('product_code, is_active, limits')
                .eq('account_id', data.account_id),
              supabase
                .from('account_feature_rollouts')
                .select('feature_key, is_enabled, limits')
                .eq('account_id', data.account_id),
            ]);
          const { data: account, error: accountErr } = accountResult;
          if (accountErr) {
            console.error('[AuthProvider] fetchAccount error:', {
              message: accountErr.message,
              details: accountErr.details,
              hint: accountErr.hint,
              code: accountErr.code,
            });
          } else if (account) {
            accountRow = {
              id: account.id,
              name: account.name,
              default_currency: account.default_currency ?? DEFAULT_CURRENCY,
              billing_status: isBillingStatus(account.billing_status)
                ? account.billing_status
                : 'trialing',
              trial_started_at: account.trial_started_at ?? null,
              trial_ends_at: account.trial_ends_at ?? null,
              billing_period: isBillingPeriod(account.billing_period)
                ? account.billing_period
                : null,
              subscription_started_at: account.subscription_started_at ?? null,
              subscription_ends_at: account.subscription_ends_at ?? null,
              manual_billing_note: account.manual_billing_note ?? null,
              billing_updated_at: account.billing_updated_at ?? null,
              plan_code:
                account.plan_code === 'essential' ||
                account.plan_code === 'complete' ||
                account.plan_code === 'lifetime'
                  ? account.plan_code
                  : 'trial',
              billing_provider: account.billing_provider ?? null,
              billing_provider_customer_id:
                account.billing_provider_customer_id ?? null,
              billing_provider_subscription_id:
                account.billing_provider_subscription_id ?? null,
              billing_cycle_started_at:
                account.billing_cycle_started_at ?? null,
              billing_cycle_ends_at: account.billing_cycle_ends_at ?? null,
              max_members: account.max_members ?? 3,
              max_whatsapp_connections: account.max_whatsapp_connections ?? 1,
              essential_billing_enabled:
                account.essential_billing_enabled === true,
              radar_credits_enabled: account.radar_credits_enabled === true,
              lead_intake_enabled: account.lead_intake_enabled === true,
              mirror_send_enabled: account.mirror_send_enabled === true,
              mirror_send_beta_enabled:
                account.mirror_send_beta_enabled === true,
            };
          }

          accountCapabilities = createBaseCapabilities(data.account_id);
          if (productsResult.error || featuresResult.error) {
            capabilitiesSchemaUnavailable =
              isMissingCapabilitiesSchemaError(productsResult.error) ||
              isMissingCapabilitiesSchemaError(featuresResult.error);
            console.error('[AuthProvider] fetchCapabilities error:', {
              products: productsResult.error,
              features: featuresResult.error,
            });
          } else {
            accountCapabilities = resolveAccountCapabilities({
              accountId: data.account_id,
              products: productsResult.data,
              features: featuresResult.data,
            });
          }
        }

        const { data: platformRow, error: platformErr } = await supabase
          .from('platform_admins')
          .select('user_id')
          .eq('user_id', userId)
          .eq('is_active', true)
          .maybeSingle();
        if (platformErr && platformErr.code !== 'PGRST116') {
          console.error('[AuthProvider] fetchPlatformAdmin error:', {
            message: platformErr.message,
            details: platformErr.details,
            hint: platformErr.hint,
            code: platformErr.code,
          });
        }
        platformAdmin = !!platformRow;
        if (platformAdmin && data.account_id && capabilitiesSchemaUnavailable) {
          accountCapabilities = createLegacyPlatformAdminCapabilities(
            data.account_id
          );
        }

        // Narrow the DB enum into our AccountRole union. The DB
        // constraint should make this unconditional, but a future
        // migration that broadens the enum without updating TS would
        // otherwise crash here — fall back to null and let UI gates
        // treat the caller as least-privileged.
        const accountRole = isAccountRole(data.account_role)
          ? data.account_role
          : null;

        setProfile({
          id: data.id,
          full_name: data.full_name,
          email: data.email,
          avatar_url: data.avatar_url,
          role: data.role,
          // `beta_features` is `NOT NULL DEFAULT ARRAY[]` in the DB, but
          // narrow defensively in case the column hasn't been migrated yet
          // (older deployments running 011 lazily) — `null` reads as no
          // opt-ins, which is the safe default for any future beta gate.
          beta_features: data.beta_features ?? [],
          ui_experience: isUiExperience(data.ui_experience)
            ? data.ui_experience
            : DEFAULT_UI_EXPERIENCE,
          account_id: data.account_id ?? null,
          account_role: accountRole,
        });
        setAccount(accountRow);
        setCapabilities(accountCapabilities);
        setIsPlatformAdmin(platformAdmin);
      } else {
        lastFetchedUserIdRef.current = null;
        setIsPlatformAdmin(false);
        setCapabilities(null);
      }
    } catch (err) {
      console.error('[AuthProvider] fetchProfile threw:', err);
      lastFetchedUserIdRef.current = null;
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    const safetyTimer = setTimeout(() => {
      if (mounted) {
        console.warn('[AuthProvider] getSession() timed out after 3s');
        setLoading(false);
        setProfileLoading(false);
      }
    }, 3000);

    const init = async () => {
      try {
        const {
          data: { session },
          error,
        } = await supabase.auth.getSession();

        if (error)
          console.error('[AuthProvider] getSession error:', error.message);

        if (!mounted) return;
        const currentUser = session?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          // Don't block session loading on profile fetch — chrome
          // (header, sidebar) can render from the user object alone,
          // profile enriches async. Callers that need to branch on
          // profile data gate on `profileLoading` instead.
          fetchProfile(currentUser.id);
        } else {
          // No user → no profile to load. Flip profileLoading off so
          // pages that gate on it don't wait forever on the logged-out
          // path (the route guard or redirect should fire instead).
          setProfileLoading(false);
        }
      } catch (err) {
        console.error('[AuthProvider] init threw:', err);
      } finally {
        if (mounted) setLoading(false);
        clearTimeout(safetyTimer);
      }
    };

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const currentUser = session?.user ?? null;
      setUser(currentUser);

      if (currentUser) {
        if (currentUser.id !== lastFetchedUserIdRef.current) {
          fetchProfile(currentUser.id);
        }
      } else {
        lastFetchedUserIdRef.current = null;
        setProfile(null);
        setAccount(null);
        setIsPlatformAdmin(false);
        setCapabilities(null);
        setProfileLoading(false);
      }

      setLoading(false);
    });

    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  // Billing and account limits can be changed by a platform admin while the
  // customer keeps the app open. Refresh the account whenever the tab becomes
  // active again so a manual payment approval does not remain blocked behind
  // stale client state. A short throttle avoids duplicate focus/visibility
  // events triggering the same request twice.
  useEffect(() => {
    const refreshVisibleAccount = () => {
      if (!user?.id || document.visibilityState !== 'visible') return;

      const now = Date.now();
      if (now - lastAccountRefreshAtRef.current < 5_000) return;
      lastAccountRefreshAtRef.current = now;
      void fetchProfile(user.id);
    };

    window.addEventListener('focus', refreshVisibleAccount);
    document.addEventListener('visibilitychange', refreshVisibleAccount);

    return () => {
      window.removeEventListener('focus', refreshVisibleAccount);
      document.removeEventListener('visibilitychange', refreshVisibleAccount);
    };
  }, [fetchProfile, user?.id]);

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setAccount(null);
    setIsPlatformAdmin(false);
    setCapabilities(null);
    window.location.href = '/login';
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return;
    await fetchProfile(user.id);
  }, [user?.id, fetchProfile]);

  const updateUiExperience = useCallback(
    async (next: UiExperience) => {
      if (!user?.id || !profile) return false;

      const previous = profile.ui_experience;
      setProfile((current) =>
        current ? { ...current, ui_experience: next } : current
      );

      const supabase = createClient();
      const { error } = await supabase
        .from('profiles')
        .update({ ui_experience: next })
        .eq('user_id', user.id);

      if (error) {
        console.error('[AuthProvider] updateUiExperience error:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setProfile((current) =>
          current ? { ...current, ui_experience: previous } : current
        );
        return false;
      }

      return true;
    },
    [profile, user?.id]
  );

  // Derive the role booleans once per profile change rather than on
  // every consumer render. Cheap regardless, but the memo also gives
  // each derived value a stable identity for React.memo / useEffect
  // dependencies downstream.
  const derived = useMemo(() => {
    const role = profile?.account_role ?? null;
    return {
      accountRole: role,
      accountId: profile?.account_id ?? null,
      isOwner: role === 'owner',
      isAdmin: role === 'admin',
      isAgent: role === 'agent',
      isViewer: role === 'viewer',
      canManageMembers: role ? canManageMembersFor(role) : false,
      canEditSettings: role ? canEditSettingsFor(role) : false,
      canSendMessages: role ? canSendMessagesFor(role) : false,
    };
  }, [profile?.account_role, profile?.account_id]);

  const hasAdvancedFeature = useCallback(
    (feature: AdvancedFeatureKey) => hasAccountFeature(capabilities, feature),
    [capabilities]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        profileLoading,
        signOut,
        refreshProfile,
        updateUiExperience,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        isPlatformAdmin,
        capabilities,
        hasAdvancedFeature,
        ...derived,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth — read the shared auth state from context.
 * Must be used inside an <AuthProvider>.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // Fallback for components rendered outside the provider (shouldn't
    // happen in normal flow, but don't crash the page). Account state
    // collapses to least-privileged null — every `canX` boolean is
    // false so UI gates fail closed.
    return {
      user: null,
      profile: null,
      loading: false,
      profileLoading: false,
      signOut: async () => {
        window.location.href = '/login';
      },
      refreshProfile: async () => {},
      updateUiExperience: async () => false,
      account: null,
      isPlatformAdmin: false,
      capabilities: null,
      hasAdvancedFeature: () => false,
      defaultCurrency: DEFAULT_CURRENCY,
      accountId: null,
      accountRole: null,
      isOwner: false,
      isAdmin: false,
      isAgent: false,
      isViewer: false,
      canManageMembers: false,
      canEditSettings: false,
      canSendMessages: false,
    };
  }
  return ctx;
}
