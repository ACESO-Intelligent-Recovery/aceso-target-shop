import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/server/http";
import { quoteShipping } from "@/lib/shipping";

/** GET /api/shipping/quote?zip=94107 -> the delivery options for that ZIP code. */
export function GET(request: NextRequest) {
  const zip = request.nextUrl.searchParams.get("zip") ?? "";
  const quote = quoteShipping(zip);
  if (!quote) return errorResponse(422, "invalid_zip", "Enter a 5-digit ZIP code.");
  return NextResponse.json(quote);
}
