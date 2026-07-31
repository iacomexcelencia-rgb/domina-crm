import type { SupabaseClient } from "@supabase/supabase-js";

export async function loadActivePlatformAdminUserIds(
  db: SupabaseClient,
): Promise<Set<string>> {
  const { data, error } = await db
    .from("platform_admins")
    .select("user_id")
    .eq("is_active", true);

  if (error) {
    console.error("[platform-admin-runtime] access check failed:", error);
    return new Set();
  }

  return new Set(
    (data ?? [])
      .map((row) => row.user_id)
      .filter((userId): userId is string => typeof userId === "string"),
  );
}

export async function isActivePlatformAdminUser(
  db: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    console.error("[platform-admin-runtime] access check failed:", error);
    return false;
  }

  return Boolean(data);
}
