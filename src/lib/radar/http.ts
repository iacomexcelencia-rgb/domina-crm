import { NextResponse } from "next/server";

import { toErrorResponse } from "@/lib/auth/account";
import { RadarPlacesError } from "@/lib/radar/google-places";
import { RadarError } from "@/lib/radar/server";

export function toRadarErrorResponse(err: unknown): NextResponse {
  if (err instanceof RadarError || err instanceof RadarPlacesError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status },
    );
  }

  return toErrorResponse(err);
}
