import { NextResponse } from "next/server";

import { requireActiveAccount } from "@/lib/auth/account";
import { importProspects, runAutomaticDiscovery } from "@/lib/radar/server";
import { toRadarErrorResponse } from "@/lib/radar/http";

export async function POST(request: Request) {
  try {
    const ctx = await requireActiveAccount("agent");
    const input = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    if (input.mode === "import") {
      const result = await importProspects(ctx, input);
      return NextResponse.json(result, { status: 201 });
    }

    const result = await runAutomaticDiscovery(ctx, input);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
