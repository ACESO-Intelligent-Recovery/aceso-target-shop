import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, handleRouteError, readJson } from "@/lib/server/http";
import { buildLines, checkPromo, parseItems } from "@/lib/server/order-service";
import { getStore } from "@/lib/server/store";
import { readShopper } from "@/lib/session";

/**
 * POST /api/promo/validate {code, subtotal, email?, items?}
 * Says whether a code would apply, and the discount. It does not use the code up:
 * that happens when the order is placed.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJson(request)) as Record<string, unknown> | null;
    const code = body?.code;
    const subtotal = body?.subtotal;
    const email = body?.email;
    if (typeof code !== "string" || code.trim() === "") {
      return errorResponse(422, "invalid_promo", "Enter a promo code.");
    }
    if (typeof subtotal !== "number" || !Number.isFinite(subtotal) || subtotal < 0) {
      return errorResponse(422, "invalid_subtotal", "The subtotal must be a positive number.");
    }

    const result = await checkPromo(getStore(), {
      code,
      subtotal,
      ...(typeof email === "string" && { email }),
      lines: buildLines(parseItems(Array.isArray(body?.items) ? body.items : [])),
      username: readShopper(request.cookies).username,
    });
    if (!result.valid) {
      return NextResponse.json({ valid: false, code: result.code, reason: result.reason, message: result.message });
    }
    return NextResponse.json({
      valid: true,
      code: result.promo.code,
      description: result.promo.description,
      discount: result.discount,
      freeExpress: result.freeExpress,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
