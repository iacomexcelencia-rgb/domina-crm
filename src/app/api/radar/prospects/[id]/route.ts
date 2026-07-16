import { NextResponse } from "next/server";

import { requireActiveAccount } from "@/lib/auth/account";
import { updateProspect } from "@/lib/radar/server";
import { toRadarErrorResponse } from "@/lib/radar/http";

interface Params {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireActiveAccount("agent");
    const { id } = await params;
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const prospect = await updateProspect(ctx, id, input);
    return NextResponse.json({ prospect });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
