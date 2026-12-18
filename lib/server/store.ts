/**
 * The shop's saved state: placed orders and promo redemptions, kept on the server.
 *
 * Two backends share one interface:
 * - memory (default): lives as long as the server process. Every fresh start of the
 *   shop begins empty, so journeys that place orders are repeatable.
 * - file: set LAB_SHOP_DATA_DIR to keep the state in <dir>/lab-shop-state.json
 *   across restarts.
 *
 * All changes go through update(), which runs one change at a time, so two orders
 * placed together cannot both take the last redemption of a promo.
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Order } from "../orders";
import type { CartLineRecord } from "./carts";

export interface PromoRedemption {
  code: string;
  email: string;
  orderId: string;
  redeemedAt: string;
}

export interface ShopState {
  nextOrderNumber: number;
  orders: Order[];
  promoRedemptions: PromoRedemption[];
  /** Cart lines by cart id. */
  carts: Record<string, CartLineRecord[]>;
  /** Products listed after the catalogue was built: newest last. */
  newArrivals: { name: string; price: number; listedAt: string }[];
}

export interface StateStore {
  read(): Promise<ShopState>;
  /** Applies change to a copy of the state, saves it, and returns change's result. */
  update<T>(change: (state: ShopState) => T): Promise<T>;
}

export const FIRST_ORDER_NUMBER = 100001;
export const STATE_FILE_NAME = "lab-shop-state.json";

export function emptyState(): ShopState {
  return { nextOrderNumber: FIRST_ORDER_NUMBER, orders: [], promoRedemptions: [], carts: {}, newArrivals: [] };
}

function copyState(state: ShopState): ShopState {
  return structuredClone(state);
}

abstract class SerializedStore implements StateStore {
  private queue: Promise<unknown> = Promise.resolve();

  protected abstract load(): Promise<ShopState>;
  protected abstract save(state: ShopState): Promise<void>;

  async read(): Promise<ShopState> {
    await this.queue.catch(() => undefined);
    return copyState(await this.load());
  }

  update<T>(change: (state: ShopState) => T): Promise<T> {
    const run = this.queue
      .catch(() => undefined)
      .then(async () => {
        const draft = copyState(await this.load());
        const result = change(draft);
        await this.save(draft);
        return result;
      });
    this.queue = run;
    return run;
  }
}

export class MemoryStore extends SerializedStore {
  private state: ShopState;

  constructor(initial: ShopState = emptyState()) {
    super();
    this.state = copyState(initial);
  }

  protected async load(): Promise<ShopState> {
    return this.state;
  }

  protected async save(state: ShopState): Promise<void> {
    this.state = copyState(state);
  }
}

export class FileStore extends SerializedStore {
  readonly path: string;

  constructor(private readonly dir: string) {
    super();
    this.path = join(dir, STATE_FILE_NAME);
  }

  protected async load(): Promise<ShopState> {
    try {
      const saved = JSON.parse(await readFile(this.path, "utf8")) as Partial<ShopState>;
      return { ...emptyState(), ...saved };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw error;
    }
  }

  protected async save(state: ShopState): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    // Write a temporary file and rename it, so a crash never leaves half a file.
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(state, null, 2), "utf8");
    await rename(temporary, this.path);
  }
}

export function createStore(env: Record<string, string | undefined> = process.env): StateStore {
  const dir = env.LAB_SHOP_DATA_DIR?.trim();
  return dir ? new FileStore(dir) : new MemoryStore();
}

// One store per server process. Kept on globalThis so that `next dev` reloading a
// module does not drop the orders placed so far.
const globalStore = globalThis as typeof globalThis & { __labShopStore?: StateStore };

export function getStore(): StateStore {
  globalStore.__labShopStore ??= createStore();
  return globalStore.__labShopStore;
}
