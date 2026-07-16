import { NextResponse } from "next/server";

import { requireActiveAccount } from "@/lib/auth/account";
import { getRadarSnapshot } from "@/lib/radar/server";
import { toRadarErrorResponse } from "@/lib/radar/http";

export async function GET() {
  try {
    const ctx = await requireActiveAccount("viewer");
    const snapshot = await getRadarSnapshot(ctx);
    return NextResponse.json(snapshot);
  } catch (err) {
    return toRadarErrorResponse(err);
  }
}
