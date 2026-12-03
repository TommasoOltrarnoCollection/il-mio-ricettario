export interface PublicConfig { url: string; key: string }

export function parsePublicConfig(url?: string, key?: string, allowLocalGateway = false): PublicConfig | null {
  if (!url && !key) return null
  if (!url || !key) throw new Error('Incomplete public catalog configuration')
  const endpoint = new URL(url)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) ||
    (allowLocalGateway && endpoint.origin === 'http://kong:8000')
  if ((endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) ||
    endpoint.pathname !== '/' || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) {
    throw new Error('Invalid public catalog endpoint')
  }
  let anonymous = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key)
  if (!anonymous && key.split('.').length === 3) {
    try {
      const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
      anonymous = payload.role === 'anon' && !payload.sub
    } catch { /* Unsupported credentials are rejected. */ }
  }
  if (!anonymous) throw new Error('An anonymous public key is required')
  return {url: endpoint.origin, key}
}
