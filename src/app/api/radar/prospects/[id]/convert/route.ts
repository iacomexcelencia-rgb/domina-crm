import { NextResponse } from "next/server";

import { requireActiveAccount } from "@/lib/auth/account";
import { convertProspect } from "@/lib/radar/server";
import { toRadarErrorResponse } from "@/lib/radar/http";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await requireActiveAccount("agent");
    const { id } = await params;
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const result = await convertProspect(ctx, id, input);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
