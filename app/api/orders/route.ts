import { NextResponse, type NextRequest } from "next/server";
import { clientIp, errorResponse, handleRouteError, readJson, requireShopper } from "@/lib/server/http";
import { listOrders, placeOrder } from "@/lib/server/order-service";
import { checkOrderRateLimit } from "@/lib/server/rate-limit";
import { readShopper } from "@/lib/server/session";
import { getStore } from "@/lib/server/store";

/** POST /api/orders -> 201 with the saved order. Prices are worked out on the server. */
export async function POST(request: NextRequest) {
  try {
    const shopper = requireShopper(request);
    const ip = clientIp(request);
    checkOrderRateLimit({ sessionId: shopper.sessionId, ...(ip && { ip }) });
    const body = await readJson(request);
    const order = await placeOrder(getStore(), body, shopper);
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}

/** GET /api/orders -> the signed-in account's orders, newest first. */
export async function GET(request: NextRequest) {
  const { username } = readShopper(request.cookies);
  if (!username) return errorResponse(401, "not_signed_in", "Sign in to see your orders.");
  try {
    const orders = await listOrders(getStore(), username);
    return NextResponse.json({ orders });
  } catch (error) {
    return handleRouteError(error);
  }
}
