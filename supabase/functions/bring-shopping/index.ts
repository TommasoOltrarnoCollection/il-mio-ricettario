import { parsePublicConfig, type PublicConfig } from '../_shared/public-config.ts'
import { serveShoppingRecipe } from './handler.ts'

function publicConfig(env: Pick<typeof Deno.env, 'get'>): PublicConfig | null {
  try {
    const url = env.get('SUPABASE_URL')
    const keys = JSON.parse(env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}')
    return parsePublicConfig(url, keys.default || env.get('SUPABASE_ANON_KEY'), true)
  } catch {
    return null
  }
}

export function createShoppingHandler(env: Pick<typeof Deno.env, 'get'> = Deno.env, upstream: typeof fetch = fetch) {
  const config = publicConfig(env)
  return (request: Request) => serveShoppingRecipe(request, config, upstream)
}

if (import.meta.main) Deno.serve(createShoppingHandler())
