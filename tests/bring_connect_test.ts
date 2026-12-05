import { Bring } from "../supabase/functions/bring-connect/bring.ts";
import {
  type Change,
  type Client,
  ConnectError,
  type Item,
  type Provider,
  type Store,
} from "../supabase/functions/bring-connect/model.ts";
import { execute } from "../supabase/functions/bring-connect/operations.ts";

const HOME = "4c3a1583-3d42-46e7-9c58-bf31da2185ef";
const OTHER = "31c67654-4005-4114-bfe2-cc9fa9bc6a05";
const ITEM = "3b7dc709-33bf-4202-b32e-ca7396996701";
const USER = "66645bba-73b2-4e8d-a5a2-f1a211dafba0";
const SPEC = {
  scopes: ["read", "add", "edit", "remove"],
  lists: [HOME],
  defaultList: HOME,
} as Client;

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, obtained ${
        JSON.stringify(actual)
      }`,
    );
  }
}

async function rejects(action: Promise<unknown>, code: string) {
  try {
    await action;
  } catch (error) {
    if (error instanceof ConnectError && error.code === code) return;
    throw error;
  }
  throw new Error("Missing expected error: " + code);
}

class TestStore implements Store {
  locked = false;
  authorize() {
    return Promise.resolve(SPEC);
  }
  acquire() {
    if (this.locked) return Promise.resolve(false);
    this.locked = true;
    return Promise.resolve(true);
  }
  release() {
    this.locked = false;
    return Promise.resolve();
  }
}

class TestBring implements Provider {
  items: Item[] = [];
  writes: Change[][] = [];
  ignoreChanges = false;

  lists() {
    return Promise.resolve([{ id: HOME, name: "CASA" }, {
      id: OTHER,
      name: "Privata",
    }]);
  }

  read() {
    return Promise.resolve({
      items: structuredClone(this.items),
      shared: true,
    });
  }

  catalog() {
    return Promise.resolve(
      new Map([["Milch", "Latte"], ["Brot", "Pane"], ["Eier", "Uova"]]),
    );
  }

  change(_list: string, changes: Change[]) {
    this.writes.push(changes);
    if (!this.ignoreChanges) {
      for (const change of changes) {
        const existing = this.items.find((item) => item.id === change.id);
        if (change.operation === "REMOVE") {
          this.items = this.items.filter((item) => item.id !== change.id);
        } else if (existing) {
          existing.quantity = change.quantity;
        } else {
          this.items.push({
            id: crypto.randomUUID(),
            article: change.article,
            quantity: change.quantity,
          });
        }
      }
    }
    return Promise.resolve();
  }
}

Deno.test("read shared list and no cross-list discovery or guessed ID", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  provider.items.push({ id: ITEM, article: "Milch", quantity: "1 l" });
  equal(await execute(SPEC, "bring_list_lists", {}, provider, store), {
    lists: [{ id: HOME, name: "CASA" }],
  });
  equal(await execute(SPEC, "bring_list_items", {}, provider, store), {
    list_id: HOME,
    shared: true,
    items: [{ id: ITEM, name: "Latte", quantity: "1 l" }],
  });
  await rejects(
    execute(SPEC, "bring_list_items", { list_id: OTHER }, provider, store),
    "forbidden",
  );
});

Deno.test("bulk plan is idempotent and preserves existing quantities", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  provider.items.push({ id: ITEM, article: "Milch", quantity: "1 l" });
  const input = {
    items: [{ name: " LATTE ", quantity: "2 l" }, {
      name: "pane",
      quantity: "500 g",
    }, { name: "Brot", quantity: "500 g" }],
  };
  await execute(SPEC, "bring_add_items", input, provider, store);
  await execute(SPEC, "bring_add_items", input, provider, store);
  equal(provider.writes, [[{
    article: "Brot",
    quantity: "500 g",
    operation: "TO_PURCHASE",
  }]]);
  equal(provider.items.map(({ article, quantity }) => [article, quantity]), [[
    "Milch",
    "1 l",
  ], ["Brot", "500 g"]]);
});

Deno.test("same ingredient with conflicting quantities fails before touching Bring", async () => {
  const provider = new TestBring();
  await rejects(
    execute(
      SPEC,
      "bring_add_items",
      {
        items: [{ name: "pane", quantity: "1 kg" }, {
          name: "BROT",
          quantity: "2 kg",
        }],
      },
      provider,
      new TestStore(),
    ),
    "conflicting_quantities",
  );
  equal(provider.writes.length, 0);
});

Deno.test("parallel adds are serialized across callers and a retry is idempotent", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  const add = () =>
    execute(
      SPEC,
      "bring_add_item",
      { name: "Pane", quantity: "2" },
      provider,
      store,
    );
  const a = add();
  const b = add();
  await rejects(b, "list_busy");
  await a;
  await add();
  equal(provider.items.length, 1);
  equal(provider.writes.length, 1);
});

Deno.test("update targets UUID, rename preserves quantity, remove is idempotent", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  provider.items.push({ id: ITEM, article: "Milch", quantity: "1 l" });
  await execute(
    SPEC,
    "bring_update_item",
    { item_id: ITEM, quantity: "3" },
    provider,
    store,
  );
  equal(provider.items[0].quantity, "3");
  await execute(
    SPEC,
    "bring_update_item",
    { item_id: ITEM, name: "Uova" },
    provider,
    store,
  );
  equal(provider.items.map(({ article, quantity }) => [article, quantity]), [[
    "Eier",
    "3",
  ]]);
  const replacement = provider.items[0].id;
  equal(
    await execute(
      SPEC,
      "bring_remove_item",
      { item_id: replacement },
      provider,
      store,
    ),
    { list_id: HOME, id: replacement, removed: true },
  );
  equal(
    await execute(
      SPEC,
      "bring_remove_item",
      { item_id: replacement },
      provider,
      store,
    ),
    { list_id: HOME, id: replacement, removed: false },
  );
});

Deno.test("unconfirmed rename preserves old item and holds the lease", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  provider.items.push({ id: ITEM, article: "Milch", quantity: "1 l" });
  provider.ignoreChanges = true;
  await rejects(
    execute(
      SPEC,
      "bring_update_item",
      { item_id: ITEM, name: "Pane" },
      provider,
      store,
    ),
    "bring_unconfirmed",
  );
  equal(provider.items.map((item) => item.id), [ITEM]);
  equal(provider.writes.length, 1);
  equal(store.locked, true);
});

Deno.test("management role cannot remove or update and rejects unexpected fields", async () => {
  const provider = new TestBring();
  const store = new TestStore();
  const management: Client = { ...SPEC, scopes: ["read", "add"] };
  await rejects(
    execute(
      management,
      "bring_remove_item",
      { item_id: ITEM },
      provider,
      store,
    ),
    "forbidden",
  );
  await rejects(
    execute(
      management,
      "bring_update_item",
      { item_id: ITEM, quantity: "" },
      provider,
      store,
    ),
    "forbidden",
  );
  await rejects(
    execute(
      management,
      "bring_add_item",
      { name: "Pane", client: "anything" },
      provider,
      store,
    ),
    "invalid_arguments",
  );
});

Deno.test("Bring adapter uses v2 mutations, loads translated catalog and keeps credentials on the API host", async () => {
  const endpoints: string[] = [];
  const provider = new Bring(
    () =>
      Promise.resolve({ email: "fixture@example.org", password: "fixture" }),
    ((url: string, init?: RequestInit) => {
      const parsed = new URL(url);
      const headers = new Headers(init?.headers);
      endpoints.push(parsed.pathname);
      if (parsed.hostname === "web.getbring.com") {
        equal(headers.has("authorization"), false);
        return Promise.resolve(Response.json({ Milch: "Latte" }));
      }
      equal(parsed.hostname, "api.getbring.com");
      equal(init?.redirect, "error");
      if (parsed.pathname.endsWith("/v2/bringauth")) {
        equal(init?.method, "POST");
        equal(
          new URLSearchParams(init?.body as URLSearchParams).get("email"),
          "fixture@example.org",
        );
        return Promise.resolve(Response.json({
          uuid: USER,
          publicUuid: USER,
          access_token: "fixture.jwt.token",
          expires_in: 3600,
        }));
      }
      equal(headers.get("authorization"), "Bearer fixture.jwt.token");
      if (parsed.pathname.endsWith("/items")) {
        const rows = JSON.parse(String(init?.body)).changes;
        equal(init?.method, "PUT");
        equal(rows[0].itemId, "Milch");
        equal(rows[0].uuid, ITEM);
        equal(rows[0].spec, "3 l");
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (parsed.pathname.endsWith("/lists")) {
        return Promise.resolve(
          Response.json({ lists: [{ listUuid: HOME, name: "CASA" }] }),
        );
      }
      if (parsed.pathname.includes("bringusersettings/")) {
        return Promise.resolve(Response.json({ userlistsettings: [] }));
      }
      if (parsed.pathname.includes("v2/bringusers/")) {
        return Promise.resolve(
          Response.json({ userLocale: { language: "it", country: "IT" } }),
        );
      }
      equal(parsed.pathname, "/rest/v2/bringlists/" + HOME);
      return Promise.resolve(Response.json({
        uuid: HOME,
        status: "SHARED",
        items: {
          purchase: [{ uuid: ITEM, itemId: "Milch", specification: "1 l" }],
        },
      }));
    }) as typeof fetch,
  );
  equal(await provider.lists(), [{ id: HOME, name: "CASA" }]);
  equal((await provider.read(HOME)).shared, true);
  equal((await provider.catalog(HOME)).get("Milch"), "Latte");
  await provider.change(HOME, [{
    id: ITEM,
    article: "Milch",
    quantity: "3 l",
    operation: "TO_PURCHASE",
  }]);
  equal(endpoints.filter((path) => path.endsWith("bringauth")).length, 1);
});
