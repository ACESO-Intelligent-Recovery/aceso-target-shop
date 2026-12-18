import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, handleRouteError, readJson } from "@/lib/server/http";
import { getStore } from "@/lib/server/store";

/** POST /api/new-arrivals {name, price} -> lists a new product on /new (the lab's listing tool). */
export async function POST(request: NextRequest) {
  try {
    const { name, price } = ((await readJson(request)) ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || name.trim() === "" || typeof price !== "number" || !(price > 0)) {
      return errorResponse(422, "invalid_product", "A new product needs a name and a price.");
    }
    const product = { name: name.trim(), price, listedAt: new Date().toISOString() };
    await getStore().update((state) => state.newArrivals.push(product));
    revalidateTag("catalogue", { expire: 0 });
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
