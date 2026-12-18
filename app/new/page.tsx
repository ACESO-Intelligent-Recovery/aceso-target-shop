import { unstable_cache } from "next/cache";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Products listed since the catalogue was built; cached until a new listing (see /api/new-arrivals). */
const newArrivals = unstable_cache(async () => (await getStore().read()).newArrivals, ["new-arrivals"], { tags: ["catalogue"] });

export default async function NewArrivalsPage() {
  const products = await newArrivals();
  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-4">
      <h1 className="text-2xl font-bold text-neutral-900">New arrivals</h1>
      {products.length === 0 && <p className="text-sm text-neutral-500">Nothing new yet.</p>}
      <ul className="divide-y divide-neutral-200 text-sm">
        {products.map((product) => (
          <li key={product.listedAt + product.name} className="py-2 flex justify-between"><span>{product.name}</span><span>${product.price.toFixed(2)}</span></li>
        ))}
      </ul>
    </div>
  );
}
