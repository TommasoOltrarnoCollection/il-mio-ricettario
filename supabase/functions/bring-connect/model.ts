export class ConnectError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly uncertain = false,
  ) {
    super(message);
  }
}

export function asError(error: unknown): ConnectError {
  if (error instanceof ConnectError) return error;
  return new ConnectError(
    "internal_error",
    "Errore interno del connettore.",
    500,
  );
}

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function object(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}

export function key(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export type Scope = "read" | "add" | "edit" | "remove" | "setup";

export interface Client {
  lists: string[];
  defaultList: string | null;
  scopes: Scope[];
}

export interface ListInfo {
  id: string;
  name: string;
}

export interface Item {
  id: string;
  article: string;
  quantity: string;
}

export interface ShoppingList {
  shared: boolean | null;
  items: Item[];
}

export interface Change {
  article: string;
  quantity: string;
  id?: string;
  operation: "TO_PURCHASE" | "REMOVE";
}

export interface Provider {
  lists(): Promise<ListInfo[]>;
  read(list: string): Promise<ShoppingList>;
  catalog(list: string): Promise<Map<string, string>>;
  change(list: string, changes: Change[]): Promise<void>;
}

export interface Store {
  authorize(digest: string, kind?: "api" | "access"): Promise<Client | null>;
  acquire(list: string, owner: string): Promise<boolean>;
  release(list: string, owner: string): Promise<void>;
}
