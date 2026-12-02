import { parsePublicConfig, type PublicConfig } from '../_shared/public-config.ts'
import { serveShoppingRecipe } from './handler.ts'

function publicConfig(): PublicConfig | null {
  try {
    const url = Deno.env.get('SUPABASE_URL')
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}')
    return parsePublicConfig(url, keys.default || Deno.env.get('SUPABASE_ANON_KEY'))
  } catch {
    return null
  }
}

const config = publicConfig()
Deno.serve(request => serveShoppingRecipe(request, config))
