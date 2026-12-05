import {
  type Change,
  type Client,
  ConnectError,
  type Item,
  key,
  object,
  type Provider,
  type Scope,
  type Store,
  UUID,
} from "./model.ts";

const list_id = {
  type: "string",
  format: "uuid",
  description: "UUID Bring della lista. Predefinito: CASA.",
};
const name = { type: "string", minLength: 1, maxLength: 120 };
const quantity = {
  type: "string",
  maxLength: 160,
  description:
    "Quantità e unità, per esempio 500 g. Stringa vuota per cancellarle.",
};
const item_id = { type: "string", format: "uuid" };
const input = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const tool = (
  id: string,
  scope: Scope,
  title: string,
  description: string,
  schema: ReturnType<typeof input>,
) => ({
  scope,
  name: id,
  title,
  description,
  inputSchema: schema,
  annotations: {
    readOnlyHint: scope === "read",
    destructiveHint: scope === "edit" || scope === "remove",
    idempotentHint: scope !== "edit",
    openWorldHint: true,
  },
});

const tools = [
  tool(
    "bring_list_lists",
    "read",
    "Liste Bring",
    "Elenca le liste Bring autorizzate.",
    input({}),
  ),
  tool(
    "bring_list_items",
    "read",
    "Prodotti da acquistare",
    "Legge i prodotti ancora da acquistare con quantità e indica se la lista è condivisa.",
    input({ list_id }),
  ),
  tool(
    "bring_add_item",
    "add",
    "Aggiungi prodotto",
    "Aggiunge un prodotto assente. Se esiste già, lascia invariata la sua quantità.",
    input({ list_id, name, quantity }, ["name"]),
  ),
  tool(
    "bring_add_items",
    "add",
    "Aggiungi lista della spesa",
    "Aggiunge fino a 50 ingredienti da un piano. Preserva le righe già presenti e non somma le quantità.",
    input({
      list_id,
      items: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: input({ name, quantity }, ["name"]),
      },
    }, ["items"]),
  ),
  tool(
    "bring_update_item",
    "edit",
    "Modifica prodotto",
    "Cambia nome e/o quantità del prodotto attivo identificato dal suo UUID.",
    input({ list_id, item_id, name, quantity }, ["item_id"]),
  ),
  tool(
    "bring_remove_item",
    "remove",
    "Rimuovi prodotto",
    "Rimuove dalla lista un prodotto attivo identificato dal suo UUID.",
    input({ list_id, item_id }, ["item_id"]),
  ),
];

export function available(client: Client) {
  return tools.filter((item) => client.scopes.includes(item.scope)).map(
    ({ scope: _scope, ...definition }) => definition,
  );
}

function invalid(message = "Parametri non validi.") {
  return new ConnectError("invalid_arguments", message);
}

function text(value: unknown, limit: number, empty = false) {
  if (
    typeof value !== "string" || value.length > limit ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  ) {
    throw invalid();
  }
  const clean = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!empty && !clean) throw invalid();
  return clean;
}

function id(value: unknown) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw invalid("Indica un UUID valido.");
  }
  return value.toLowerCase();
}

function checkKeys(
  args: Record<string, unknown>,
  properties: Record<string, unknown>,
) {
  if (Object.keys(args).some((field) => !Object.hasOwn(properties, field))) {
    throw invalid();
  }
}

function itemResult(item: Item, catalog: Map<string, string>) {
  return {
    id: item.id,
    name: catalog.get(item.article) ?? item.article,
    quantity: item.quantity,
  };
}

function reconcileError() {
  return new ConnectError(
    "bring_unconfirmed",
    "Esito della scrittura da verificare. Rileggi la lista prima di riprovare.",
    502,
    true,
  );
}

function matching(
  items: Item[],
  article: string,
  catalog: Map<string, string>,
): Item[] {
  const identity = key(article);
  const label = key(catalog.get(article) ?? article);
  return items.filter((item) =>
    key(item.article) === identity ||
    key(catalog.get(item.article) ?? item.article) === label
  );
}

function canonical(title: string, catalog: Map<string, string>): string {
  const target = key(title);
  const raw = [...catalog].filter(([article]) => key(article) === target);
  if (raw.length) return raw[0][0];
  const localized = [...catalog].filter(([, label]) => key(label) === target);
  if (localized.length > 1) {
    throw new ConnectError(
      "ambiguous_catalog_item",
      "Il nome corrisponde a più articoli del catalogo Bring.",
      409,
    );
  }
  return localized[0]?.[0] ?? title;
}

async function mutate<T>(list: string, store: Store, action: () => Promise<T>) {
  const owner = crypto.randomUUID();
  if (!await store.acquire(list, owner)) {
    throw new ConnectError(
      "list_busy",
      "Una scrittura è in corso. Riprova tra poco.",
      409,
    );
  }
  let release = true;
  try {
    return await action();
  } catch (error) {
    release = !(error instanceof ConnectError && error.uncertain);
    throw error;
  } finally {
    if (release) await store.release(list, owner).catch(() => undefined);
  }
}

async function confirm(provider: Provider, list: string) {
  try {
    return (await provider.read(list)).items;
  } catch {
    throw reconcileError();
  }
}

async function adds(
  provider: Provider,
  list: string,
  requested: { name: string; quantity: string }[],
) {
  const [before, catalog] = await Promise.all([
    provider.read(list),
    provider.catalog(list),
  ]);
  const pending = new Map<string, Change>();
  const items = requested.map((entry) => {
    const article = canonical(entry.name, catalog);
    const identity = key(catalog.get(article) ?? article);
    const exists = matching(before.items, article, catalog);
    if (exists.length) {
      return {
        article,
        status: "existing",
        ids: exists.map((item) => item.id),
      };
    }
    const previous = pending.get(identity);
    if (previous) {
      if (previous.quantity !== entry.quantity) {
        throw new ConnectError(
          "conflicting_quantities",
          "Il piano contiene quantità diverse per lo stesso prodotto.",
          409,
        );
      }
      return { article, status: "duplicate_input", ids: [] as string[] };
    }
    pending.set(identity, {
      article,
      quantity: entry.quantity,
      operation: "TO_PURCHASE",
    });
    return { article, status: "added", ids: [] as string[] };
  });
  const changes = [...pending.values()];
  if (changes.length) {
    await provider.change(list, changes);
    const after = await confirm(provider, list);
    for (const result of items.filter((item) => item.status === "added")) {
      const expected = pending.get(
        key(catalog.get(result.article) ?? result.article),
      );
      const matches = matching(after, result.article, catalog);
      if (matches.length !== 1 || matches[0].quantity !== expected?.quantity) {
        throw reconcileError();
      }
      result.ids = [matches[0].id];
    }
  }
  return {
    list_id: list,
    items: items.map(({ article, ...result }) => ({
      name: catalog.get(article) ?? article,
      ...result,
    })),
  };
}

export async function execute(
  client: Client,
  operation: string,
  args: Record<string, unknown>,
  provider: Provider,
  store: Store,
): Promise<unknown> {
  const tool = tools.find((entry) => entry.name === operation);
  if (!tool || !client.scopes.includes(tool.scope)) {
    throw new ConnectError("forbidden", "Operazione non autorizzata.", 403);
  }
  checkKeys(args, tool.inputSchema.properties);
  if (operation === "bring_list_lists") {
    return {
      lists: (await provider.lists()).filter((list) =>
        client.lists.includes(list.id)
      ),
    };
  }
  const list = args.list_id === undefined
    ? client.defaultList
    : id(args.list_id);
  if (!list || !client.lists.includes(list)) {
    throw new ConnectError("forbidden", "Lista non autorizzata.", 403);
  }
  if (operation === "bring_list_items") {
    const [data, catalog] = await Promise.all([
      provider.read(list),
      provider.catalog(list),
    ]);
    return {
      list_id: list,
      shared: data.shared,
      items: data.items.map((item) => itemResult(item, catalog)),
    };
  }
  if (operation === "bring_add_item" || operation === "bring_add_items") {
    const entries = operation === "bring_add_item"
      ? [
        Object.fromEntries(
          Object.entries(args).filter(([field]) => field !== "list_id"),
        ),
      ]
      : args.items;
    if (!Array.isArray(entries) || !entries.length || entries.length > 50) {
      throw invalid();
    }
    const requested = entries.map((entry) => {
      const fields = object(entry);
      if (!fields) throw invalid();
      checkKeys(fields, { name, quantity });
      return {
        name: text(fields.name, 120),
        quantity: fields.quantity === undefined
          ? ""
          : text(fields.quantity, 160, true),
      };
    });
    return await mutate(list, store, () => adds(provider, list, requested));
  }
  const itemId = id(args.item_id);
  const newName = args.name === undefined ? undefined : text(args.name, 120);
  const newQuantity = args.quantity === undefined
    ? undefined
    : text(args.quantity, 160, true);
  if (
    operation === "bring_update_item" && newName === undefined &&
    newQuantity === undefined
  ) {
    throw invalid("Indica nome o quantità da modificare.");
  }
  return await mutate(list, store, async () => {
    const current = (await provider.read(list)).items;
    const existing = current.find((item) => item.id === itemId);
    if (operation === "bring_remove_item") {
      if (!existing) return { list_id: list, id: itemId, removed: false };
      await provider.change(list, [{
        ...existing,
        operation: "REMOVE",
        quantity: "",
      }]);
      if ((await confirm(provider, list)).some((item) => item.id === itemId)) {
        throw reconcileError();
      }
      return { list_id: list, id: itemId, removed: true };
    }
    if (!existing) {
      throw new ConnectError(
        "item_not_found",
        "Prodotto da acquistare non trovato.",
        404,
      );
    }
    const catalog = await provider.catalog(list);
    const desiredQuantity = newQuantity ?? existing.quantity;
    const target = newName === undefined
      ? existing.article
      : canonical(newName, catalog);
    const rename = key(target) !== key(existing.article) &&
      key(catalog.get(target) ?? target) !==
        key(catalog.get(existing.article) ?? existing.article);
    if (!rename) {
      if (desiredQuantity === existing.quantity) {
        return itemResult(existing, catalog);
      }
      await provider.change(list, [{
        ...existing,
        operation: "TO_PURCHASE",
        quantity: desiredQuantity,
      }]);
      const updated = (await confirm(provider, list)).find((item) =>
        item.id === itemId
      );
      if (!updated || updated.quantity !== desiredQuantity) {
        throw reconcileError();
      }
      return itemResult(updated, catalog);
    }
    if (matching(current, target, catalog).length) {
      throw new ConnectError(
        "duplicate_name",
        "Il nuovo nome esiste già nella lista.",
        409,
      );
    }
    await provider.change(list, [{
      article: target,
      operation: "TO_PURCHASE",
      quantity: desiredQuantity,
    }]);
    const replacement = matching(
      await confirm(provider, list),
      target,
      catalog,
    );
    if (
      replacement.length !== 1 || replacement[0].quantity !== desiredQuantity
    ) throw reconcileError();
    try {
      await provider.change(list, [{
        ...existing,
        operation: "REMOVE",
        quantity: "",
      }]);
    } catch {
      throw reconcileError();
    }
    const after = await confirm(provider, list);
    if (
      after.some((item) => item.id === itemId) ||
      !after.some((item) => item.id === replacement[0].id)
    ) throw reconcileError();
    return { ...itemResult(replacement[0], catalog), previous_id: itemId };
  });
}
