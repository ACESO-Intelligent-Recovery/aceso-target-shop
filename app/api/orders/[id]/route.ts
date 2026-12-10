import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, handleRouteError, requireShopper } from "@/lib/server/http";
import { findOrder } from "@/lib/server/order-service";
import { getStore } from "@/lib/server/store";

/** GET /api/orders/ORD-100001 -> one order, if this browser or account placed it. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const order = await findOrder(getStore(), id, requireShopper(request));
    if (!order) return errorResponse(404, "order_not_found", "No such order.");
    return NextResponse.json({ order });
  } catch (error) {
    return handleRouteError(error);
  }
}
