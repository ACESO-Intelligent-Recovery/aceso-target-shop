import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FIRST_ORDER_NUMBER, FileStore, MemoryStore, createStore, emptyState } from "@/lib/server/store";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "lab-shop-store-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("state store", () => {
  it("starts empty", async () => {
    expect(await new MemoryStore().read()).toEqual(emptyState());
    expect(emptyState().nextOrderNumber).toBe(FIRST_ORDER_NUMBER);
  });

  it("chooses the file backend only when LAB_SHOP_DATA_DIR is set", () => {
    expect(createStore({})).toBeInstanceOf(MemoryStore);
    expect(createStore({ LAB_SHOP_DATA_DIR: "  " })).toBeInstanceOf(MemoryStore);
    expect(createStore({ LAB_SHOP_DATA_DIR: "/tmp/x" })).toBeInstanceOf(FileStore);
  });

  it("does not let callers change the saved state through a read", async () => {
    const store = new MemoryStore();
    const snapshot = await store.read();
    snapshot.nextOrderNumber = 1;
    expect((await store.read()).nextOrderNumber).toBe(FIRST_ORDER_NUMBER);
  });

  it("runs updates one at a time so none is lost", async () => {
    const store = new MemoryStore();
    const numbers = await Promise.all(
      Array.from({ length: 25 }, () =>
        store.update((state) => {
          const number = state.nextOrderNumber;
          state.nextOrderNumber += 1;
          return number;
        })
      )
    );
    expect(new Set(numbers).size).toBe(25);
    expect((await store.read()).nextOrderNumber).toBe(FIRST_ORDER_NUMBER + 25);
  });

  it("keeps the state unchanged when an update throws, and keeps working", async () => {
    const store = new MemoryStore();
    await expect(
      store.update((state) => {
        state.nextOrderNumber = 999;
        throw new Error("rejected");
      })
    ).rejects.toThrow("rejected");
    expect((await store.read()).nextOrderNumber).toBe(FIRST_ORDER_NUMBER);
    await store.update((state) => {
      state.nextOrderNumber += 1;
    });
    expect((await store.read()).nextOrderNumber).toBe(FIRST_ORDER_NUMBER + 1);
  });

  it("saves to disk and reads it back in a new store", async () => {
    const dir = await tempDir();
    const first = new FileStore(join(dir, "nested"));
    expect((await first.read()).orders).toEqual([]);
    await first.update((state) => {
      state.nextOrderNumber = 100005;
      state.promoRedemptions.push({ code: "WELCOME10", email: "a@b.co", orderId: "ORD-100004", redeemedAt: "x" });
    });

    const second = new FileStore(join(dir, "nested"));
    const state = await second.read();
    expect(state.nextOrderNumber).toBe(100005);
    expect(state.promoRedemptions).toHaveLength(1);
    expect(JSON.parse(await readFile(second.path, "utf8")).nextOrderNumber).toBe(100005);
  });
});
