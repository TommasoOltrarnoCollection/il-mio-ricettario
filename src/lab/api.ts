import { parsePublicConfig, type PublicConfig } from '../data/config'

// Client of the private lab. Credentials never appear in URLs, responses are
// never cached (cache: 'no-store') and the session lives only in this tab.

export const labStates = [
  'da_provare', 'in_sperimentazione', 'da_revisionare', 'da_riprovare',
  'confermata', 'pronta_pubblicazione', 'pubblicata', 'archiviata',
] as const
export type LabState = typeof labStates[number]
export const stateLabels: Record<LabState, string> = {
  da_provare: 'Da provare',
  in_sperimentazione: 'In sperimentazione',
  da_revisionare: 'Da revisionare',
  da_riprovare: 'Da riprovare',
  confermata: 'Confermata',
  pronta_pubblicazione: 'Pronta per la pubblicazione',
  pubblicata: 'Pubblicata',
  archiviata: 'Archiviata',
}

export interface LabSummary {
  recipe_id: string; slug: string; title: string | null; category: string; state: LabState; revision: number
  trials: number; last_tried_on: string | null; last_rating: number | null; best_rating: number | null
  has_photo: boolean; updated_at: string
}
export interface LabTrial {
  id: string; trial_number: number; recipe_revision: number; tried_on: string; rating: number | null
  outcome: string; ingredient_changes: string; quantities_used: string; actual_times: string
  actual_temperatures: string; problems: string; next_changes: string; created_at: string
}
export interface LabHistory {
  laboratorio: { recipe_id: string; state: LabState; confirmed_revision: number | null; ready_revision: number | null }
  revisione_attuale: number
  prove: LabTrial[]
  note: { id: string; body: string; trial_id: string | null; recipe_revision: number; created_at: string }[]
  foto_prove: { id: string; trial_id: string; object_path: string; caption: string }[]
  eventi: { id: number; event: string; from_state: string | null; to_state: string | null; recipe_revision: number; recorded_at: string; detail: Record<string, unknown> }[]
}

export class LabError extends Error {
  status: number
  constructor(status: number, message = 'Richiesta non riuscita') { super(message); this.status = status }
}

interface Session { access_token: string; refresh_token: string; expires_at: number }
const sessionKey = 'ricettario.lab.session.v1'

export function labConfig(): PublicConfig | null {
  return parsePublicConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
}

function storage(): Storage | undefined {
  try { return window.sessionStorage } catch { return undefined }
}
function readSession(): Session | null {
  try {
    const value = JSON.parse(storage()?.getItem(sessionKey) ?? 'null') as Session | null
    return value && typeof value.access_token === 'string' && typeof value.refresh_token === 'string' ? value : null
  } catch { return null }
}
function writeSession(value: Session | null) {
  try {
    if (value) storage()?.setItem(sessionKey, JSON.stringify(value))
    else storage()?.removeItem(sessionKey)
  } catch { /* The session then lasts only while the page is open. */ }
}

async function request(config: PublicConfig, path: string, init: { method?: string; body?: unknown; token?: string; accept?: string } = {}) {
  const response = await fetch(config.url + path, {
    method: init.method ?? 'GET',
    headers: {
      apikey: config.key,
      ...(init.token ? { Authorization: 'Bearer ' + init.token } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.accept ? { Accept: init.accept } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    let message = 'Richiesta non riuscita'
    try { message = String((await response.json() as { message?: unknown }).message ?? message) } catch { /* empty */ }
    throw new LabError(response.status, message)
  }
  return response
}

export class LabClient {
  private session: Session | null = readSession()
  constructor(private config: PublicConfig) {}

  get signedIn() { return this.session !== null }

  async signIn(email: string, password: string) {
    const response = await request(this.config, '/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })
    this.store(await response.json())
  }

  async signOut() {
    const token = this.session?.access_token
    this.session = null
    writeSession(null)
    if (token) await request(this.config, '/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => undefined)
  }

  private store(data: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }) {
    if (typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') throw new LabError(401)
    this.session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    }
    writeSession(this.session)
  }

  private async token(): Promise<string> {
    if (!this.session) throw new LabError(401)
    if (this.session.expires_at - Date.now() < 60_000) {
      try {
        const response = await request(this.config, '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST', body: { refresh_token: this.session.refresh_token },
        })
        this.store(await response.json())
      } catch (error) {
        this.session = null
        writeSession(null)
        throw error
      }
    }
    return this.session.access_token
  }

  async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const response = await request(this.config, '/rest/v1/rpc/' + name, { method: 'POST', body: args, token: await this.token() })
    return await response.json() as T
  }

  list(includeClosed: boolean) { return this.rpc<LabSummary[]>('lab_list', { p_include_closed: includeClosed }) }
  history(id: string) { return this.rpc<LabHistory>('lab_history', { p_id: id }) }
  recordTrial(id: string, trial: Record<string, unknown>) {
    return this.rpc('lab_record_trial', { p_id: id, p_trial: trial, p_request_id: crypto.randomUUID() })
  }
  addNote(id: string, body: string, trialId: string | null) {
    return this.rpc('lab_add_note', { p_id: id, p_body: body, p_trial_id: trialId, p_request_id: crypto.randomUUID() })
  }
  setState(id: string, state: string, reason: string) {
    return this.rpc('lab_set_state', { p_id: id, p_state: state, p_reason: reason || null })
  }

  async recipe(id: string): Promise<unknown> {
    const projection = [
      'id,slug,revision,status,created_at,category,base_yield,yield_unit,difficulty',
      'nutrition_raw:metadata->>nutrition_raw,info_raw:metadata->>info_raw,portions_raw:metadata->>portions_raw',
      'recipe_texts(locale,title,description,translation_state,sections,translated_markdown)',
      'recipe_ingredients(ordinal,group_it,group_en,text_it,text_en,quantity,unit,scalable)',
      'recipe_links!recipe_links_recipe_id_fkey(ordinal,target_recipe_id,target_title_it)',
    ].join(',')
    const response = await request(this.config,
      `/rest/v1/recipes?select=${encodeURIComponent(projection)}&id=eq.${encodeURIComponent(id)}`,
      { token: await this.token(), accept: 'application/vnd.pgrst.object+json' })
    return response.json()
  }

  async trialPhoto(path: string): Promise<string> {
    const response = await request(this.config,
      '/storage/v1/object/authenticated/recipe-lab-photos/' + path.split('/').map(encodeURIComponent).join('/'),
      { token: await this.token() })
    return URL.createObjectURL(await response.blob())
  }
}
