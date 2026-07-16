import { ForbiddenError, UnauthorizedError } from "@/lib/auth/account";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function requirePlatformAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) throw new UnauthorizedError();

  const admin = supabaseAdmin();
  const { data, error: adminErr } = await admin
    .from("platform_admins")
    .select("user_id, email")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();

  if (adminErr) {
    console.error("[requirePlatformAdmin] fetch error:", adminErr);
    throw new ForbiddenError("Could not verify platform admin access");
  }
  if (!data) throw new ForbiddenError("Platform admin access required");

  return { user, admin };
}
