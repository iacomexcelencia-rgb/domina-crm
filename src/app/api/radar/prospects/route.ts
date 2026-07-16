import { NextResponse } from "next/server";

import { requireActiveAccount } from "@/lib/auth/account";
import { createManualProspect } from "@/lib/radar/server";
import { toRadarErrorResponse } from "@/lib/radar/http";

export async function POST(request: Request) {
  try {
    const ctx = await requireActiveAccount("agent");
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const prospect = await createManualProspect(ctx, input);
    return NextResponse.json({ prospect }, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
