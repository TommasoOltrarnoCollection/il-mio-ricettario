import {
  type Change,
  ConnectError,
  type ListInfo,
  object,
  type Provider,
  type ShoppingList,
  UUID,
} from "./model.ts";

const API = "https://api.getbring.com/rest/";
const LOCALE = /^[a-z]{2}-[A-Z]{2}$/;
// Public application identifier used by existing Bring integrations.
const APPLICATION_ID = "cof4Nc6D8saplXjE3h3HXqHH8m7VU2i1Gs0g85Sp";

interface Session {
  user: string;
  headers: Headers;
  expires: number;
}

function unexpected(stage: string) {
  return new ConnectError(
    "bring_format_" + stage,
    "Bring ha restituito un formato imprevisto.",
    502,
  );
}

export class Bring implements Provider {
  private session?: Promise<Session>;
  private userLists?: { expires: number; value: Promise<ListInfo[]> };
  private settings?: { expires: number; value: Promise<Map<string, string>> };
  private catalogs = new Map<
    string,
    { expires: number; value: Promise<Map<string, string>> }
  >();

  constructor(
    private readonly getCredentials: () => Promise<
      { email: string; password: string } | null
    >,
    private readonly request: typeof fetch = fetch,
  ) {}

  private async send(url: string, init?: RequestInit): Promise<Response> {
    const write = init?.method === "PUT";
    try {
      return await this.request(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new ConnectError(
        "bring_unreachable",
        "Bring non ha risposto.",
        502,
        write,
      );
    }
  }

  private async decode(response: Response, stage: string) {
    try {
      return object(await response.json());
    } catch {
      throw unexpected(stage);
    }
  }

  private async login() {
    const credentials = await this.getCredentials();
    if (!credentials?.email || !credentials.password) {
      throw new ConnectError(
        "bring_unconfigured",
        "Account Bring da configurare.",
        503,
      );
    }
    const response = await this.send(API + "v2/bringauth", {
      method: "POST",
      body: new URLSearchParams({
        email: credentials.email,
        password: credentials.password,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([400, 401, 403].includes(response.status)) {
        throw new ConnectError(
          "bring_auth",
          "Bring ha rifiutato l'accesso dell'account.",
          502,
        );
      }
      throw new ConnectError(
        "bring_unavailable",
        "Accesso a Bring indisponibile.",
        503,
      );
    }
    const data = await this.decode(response, "login");
    if (
      !data || typeof data.uuid !== "string" || !UUID.test(data.uuid) ||
      typeof data.publicUuid !== "string" || !UUID.test(data.publicUuid) ||
      typeof data.access_token !== "string" ||
      !/^[\w.~-]+$/.test(data.access_token)
    ) {
      throw unexpected("login");
    }
    const headers = new Headers({
      Authorization: "Bearer " + data.access_token,
      "X-BRING-API-KEY": APPLICATION_ID,
      "X-BRING-CLIENT": "android",
      "X-BRING-APPLICATION": "bring",
      "X-BRING-COUNTRY": "IT",
      "X-BRING-USER-UUID": data.uuid,
      "X-BRING-PUBLIC-USER-UUID": data.publicUuid,
    });
    const expiresIn = Number(data.expires_in) || 0;
    return {
      user: data.uuid,
      headers,
      expires: Date.now() + Math.max(0, Math.min(expiresIn - 15, 86400)) * 1000,
    };
  }

  private async credentials() {
    let pending = this.session;
    if (pending && (await pending).expires <= Date.now()) {
      if (this.session === pending) this.session = undefined;
      pending = this.session;
    }
    if (!pending) {
      pending = this.login();
      this.session = pending;
      const attempt = pending;
      attempt.catch(() => {
        if (this.session === attempt) this.session = undefined;
      });
    }
    return await pending;
  }

  private async api(path: string, changes?: Change[]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await this.credentials();
      const headers = new Headers(session.headers);
      const expanded = path.replace("{user}", session.user);
      if (changes) headers.set("Content-Type", "application/json");
      const response = await this.send(API + expanded, {
        headers,
        method: changes ? "PUT" : "GET",
        body: changes && JSON.stringify({
          changes: changes.map(({ article, quantity, id, operation }) => ({
            accuracy: "0.0",
            altitude: "0.0",
            latitude: "0.0",
            longitude: "0.0",
            itemId: article,
            spec: quantity,
            uuid: id,
            operation,
          })),
          sender: "",
        }),
      });
      if (response.ok) return response;
      await response.body?.cancel();
      if (response.status === 401 && !changes && attempt === 0) {
        const current = this.session;
        if (current && await current === session && this.session === current) {
          this.session = undefined;
        }
        continue;
      }
      if (
        [403, 404].includes(response.status) && !changes &&
        expanded.startsWith("v2/bringlists/")
      ) {
        throw new ConnectError(
          "list_unavailable",
          "La lista non è disponibile per questo account.",
          404,
        );
      }
      if (response.status === 429) {
        throw new ConnectError(
          "bring_rate_limit",
          "Limite temporaneo di Bring. Riprova più tardi.",
          503,
        );
      }
      throw new ConnectError(
        "bring_rejected",
        "Bring ha rifiutato l'operazione.",
        502,
        Boolean(changes) && response.status >= 500,
      );
    }
    throw unexpected("session");
  }

  async lists(): Promise<ListInfo[]> {
    if (this.userLists && this.userLists.expires > Date.now()) {
      return await this.userLists.value;
    }
    const value = this.loadLists();
    const cache = { expires: Date.now() + 10_000, value };
    this.userLists = cache;
    value.catch(() => {
      if (this.userLists === cache) this.userLists = undefined;
    });
    return await value;
  }

  private async loadLists(): Promise<ListInfo[]> {
    const response = await this.api("bringusers/{user}/lists");
    const result = await this.decode(response, "lists");
    if (!result || !Array.isArray(result.lists)) throw unexpected("lists");
    return result.lists.map((entry) => {
      const list = object(entry);
      if (
        !list || typeof list.listUuid !== "string" ||
        !UUID.test(list.listUuid) ||
        typeof list.name !== "string"
      ) throw unexpected("list_entry");
      return { id: list.listUuid.toLowerCase(), name: list.name };
    });
  }

  async read(list: string): Promise<ShoppingList> {
    const result = await this.decode(
      await this.api("v2/bringlists/" + list),
      "list_read",
    );
    const nested = object(result?.items);
    const purchases = nested?.purchase ?? result?.purchase;
    const returnedList = result?.uuid ?? result?.listUuid;
    if (
      !result || (returnedList !== undefined &&
        (typeof returnedList !== "string" ||
          returnedList.toLowerCase() !== list)) ||
      !Array.isArray(purchases)
    ) {
      const fields = ["uuid", "listUuid", "status", "items", "purchase"];
      const types = fields.map((field) => {
        const value = result?.[field];
        return field + "=" + (Array.isArray(value) ? "array" : typeof value);
      });
      const detail = nested
        ? ", items.purchase=" +
          (Array.isArray(nested.purchase) ? "array" : typeof nested.purchase)
        : "";
      throw new ConnectError(
        "bring_format_list_read",
        "Formato lista Bring non riconosciuto (" + types.join(", ") + detail +
          ").",
        502,
      );
    }
    if (result.status === "INVITATION") {
      throw new ConnectError(
        "list_unavailable",
        "Accetta l'invito alla lista in Bring.",
        404,
      );
    }
    return {
      shared: result.status === "SHARED"
        ? true
        : result.status === "REGISTERED"
        ? false
        : null,
      items: purchases.map((entry) => {
        const item = object(entry);
        if (
          !item || typeof item.uuid !== "string" || !UUID.test(item.uuid) ||
          typeof item.itemId !== "string" ||
          (item.specification != null && typeof item.specification !== "string")
        ) {
          throw unexpected("list_item");
        }
        return {
          id: item.uuid.toLowerCase(),
          article: item.itemId,
          quantity: typeof item.specification === "string"
            ? item.specification
            : "",
        };
      }),
    };
  }

  private async loadSettings() {
    const [settingsResponse, userResponse] = await Promise.all([
      this.api("bringusersettings/{user}"),
      this.api("v2/bringusers/{user}"),
    ]);
    const [settings, user] = await Promise.all([
      this.decode(settingsResponse, "settings"),
      this.decode(userResponse, "profile"),
    ]);
    if (!Array.isArray(settings?.userlistsettings) || !user) {
      throw unexpected("settings");
    }
    const userLocale = object(user.userLocale);
    const language = userLocale?.language;
    const country = userLocale?.country;
    const fallback = language === "it"
      ? "it-IT"
      : language === "en"
      ? "en-US"
      : language === "de"
      ? "de-DE"
      : language === "nl"
      ? "nl-NL"
      : language === "nb"
      ? "nb-NO"
      : typeof language === "string" && typeof country === "string"
      ? language + "-" + country.toUpperCase()
      : undefined;
    const locales = new Map<string, string>();
    if (fallback && LOCALE.test(fallback)) locales.set("", fallback);
    for (const raw of settings.userlistsettings) {
      const list = object(raw);
      if (
        typeof list?.listUuid !== "string" || !Array.isArray(list.usersettings)
      ) continue;
      for (const rawSetting of list.usersettings) {
        const setting = object(rawSetting);
        if (
          setting?.key === "listArticleLanguage" &&
          typeof setting.value === "string" && LOCALE.test(setting.value)
        ) {
          locales.set(list.listUuid.toLowerCase(), setting.value);
        }
      }
    }
    return locales;
  }

  async catalog(list: string): Promise<Map<string, string>> {
    if (!this.settings || this.settings.expires <= Date.now()) {
      const cache = {
        expires: Date.now() + 300_000,
        value: this.loadSettings(),
      };
      this.settings = cache;
      cache.value.catch(() => {
        if (this.settings === cache) this.settings = undefined;
      });
    }
    const settings = await this.settings.value;
    const locale = settings.get(list) ?? settings.get("");
    if (!locale) throw unexpected("locale");
    if (locale === "de-DE") return new Map();
    const previous = this.catalogs.get(locale);
    if (previous && previous.expires > Date.now()) return await previous.value;
    const cache = {
      expires: Date.now() + 86_400_000,
      value: this.loadCatalog(locale),
    };
    this.catalogs.set(locale, cache);
    cache.value.catch(() => {
      if (this.catalogs.get(locale) === cache) this.catalogs.delete(locale);
    });
    return await cache.value;
  }

  private async loadCatalog(locale: string) {
    const response = await this.send(
      "https://web.getbring.com/locale/articles." + locale + ".json",
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new ConnectError(
        "bring_catalog",
        "Il catalogo della lista Bring è indisponibile.",
        502,
      );
    }
    const result = await this.decode(response, "catalog");
    if (!result) throw unexpected("catalog");
    const entries = Object.entries(result).filter((
      entry,
    ): entry is [string, string] => typeof entry[1] === "string");
    if (!entries.length) throw unexpected("catalog");
    return new Map(entries);
  }

  async change(list: string, changes: Change[]) {
    const response = await this.api(
      "v2/bringlists/" + list + "/items",
      changes,
    );
    await response.body?.cancel();
  }
}
