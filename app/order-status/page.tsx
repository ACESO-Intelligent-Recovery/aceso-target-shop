import Link from "next/link";
import { cookies } from "next/headers";
import { CURRENCY } from "@/lib/pricing";
import { getStore } from "@/lib/server/store";
import { readShopper } from "@/lib/session";

/** Where a tracking link (/track/ORD-100001) lands: the order's status, without personal details. */
export default async function OrderStatusPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { order: id } = await searchParams;
  const order = id ? (await getStore().read()).orders.find((candidate) => candidate.id === id) : undefined;
  const money = new Intl.NumberFormat(readShopper(await cookies()).locale ?? "en-US", { style: "currency", currency: CURRENCY });
  return (
    <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
      <h1 className="text-2xl font-bold text-neutral-900">{order ? `Order ${order.id}` : "This link is no longer valid."}</h1>
      {order && <p className="text-sm text-neutral-600">Status: <span className="font-semibold capitalize">{order.status}</span>, total {money.format(order.amounts.total)}</p>}
      <Link href="/" className="inline-block text-xs font-semibold text-emerald-600">Back to the shop</Link>
    </div>
  );
}
