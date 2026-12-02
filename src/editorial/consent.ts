import { createClient } from '@supabase/supabase-js'
import { parsePublicConfig } from '../data/config'

const status = document.querySelector<HTMLParagraphElement>('#status')!
const form = document.querySelector<HTMLFormElement>('#login')!
const consent = document.querySelector<HTMLElement>('#consent')!
const revokePanel = document.querySelector<HTMLElement>('#revoke')!
const revokeGrant = document.querySelector<HTMLButtonElement>('#revoke-grant')!
const submit = document.querySelector<HTMLButtonElement>('#submit')!
const approve = document.querySelector<HTMLButtonElement>('#approve')!
const deny = document.querySelector<HTMLButtonElement>('#deny')!
const email = document.querySelector<HTMLInputElement>('#email')!
const password = document.querySelector<HTMLInputElement>('#password')!
const params = new URLSearchParams(location.search)
const authorizationId = params.get('authorization_id')
const revoking = params.get('revoke') === '1' && !params.has('authorization_id')
if (revoking) {
  document.querySelector('#heading')!.textContent = 'Scollega Antonino'
  document.title = 'Scollega Antonino · Il mio ricettario'
}
const config = parsePublicConfig(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)

function returnToChat(raw: string) {
  const url = new URL(raw)
  if (url.origin !== 'https://chatgpt.com' || url.username || url.password) throw new Error('Destinazione OAuth inattesa.')
  location.replace(url.href)
}

if (!config || (!revoking && (!authorizationId || !/^[0-9a-f-]{36}$/i.test(authorizationId)))) {
  status.textContent = 'Richiesta mancante o scaduta. Riapri il collegamento da ChatGPT.'
} else {
  const client = createClient(config.url,config.key,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  })
  let clientId: string | undefined
  submit.disabled = false
  form.addEventListener('submit',async event => {
    event.preventDefault()
    submit.disabled = true
    status.textContent = 'Accesso in corso…'
    const credentials = {email:email.value.trim(),password:password.value}
    password.value = ''
    try {
      const login = await client.auth.signInWithPassword(credentials)
      if (login.error || !login.data.user.email_confirmed_at) throw new Error('Accesso non riuscito. Verifica le credenziali e l’indirizzo confermato.')
      const member = await client.rpc(revoking ? 'editorial_revoke_client' : 'editorial_consent')
      if (member.error || !member.data) throw new Error(revoking
        ? 'Questa identità non ha un collegamento Antonino da revocare.'
        : 'Questa identità non è abilitata a collegare Antonino.')
      if (revoking) {
        clientId = member.data
        form.hidden = true
        revokePanel.hidden = false
        status.textContent = ''
        revokeGrant.focus()
        return
      }
      const {data,error} = await client.auth.oauth.getAuthorizationDetails(authorizationId!)
      if (error || !data) throw new Error('Richiesta scaduta. Riapri il collegamento da ChatGPT.')
      if (!('authorization_id' in data)) {
        returnToChat(data.redirect_url)
        return
      }
      if (data.client.id !== member.data || new URL(data.redirect_uri).origin !== 'https://chatgpt.com') {
        throw new Error('La richiesta proviene da un client diverso da Antonino.')
      }
      form.hidden = true
      consent.hidden = false
      status.textContent = ''
    } catch (error) {
      await client.auth.signOut({scope:'local'}).catch(() => undefined)
      status.textContent = error instanceof Error ? error.message : 'Accesso non riuscito.'
      submit.disabled = false
    }
  })
  async function complete(decision: boolean) {
    approve.disabled = deny.disabled = true
    try {
      const {data,error} = decision ? await client.auth.oauth.approveAuthorization(authorizationId!,{skipBrowserRedirect:true})
        : await client.auth.oauth.denyAuthorization(authorizationId!,{skipBrowserRedirect:true})
      if (error || !data) throw new Error('Impossibile completare il collegamento. Riapri la richiesta da ChatGPT.')
      returnToChat(data.redirect_url)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Collegamento non riuscito.'
      approve.disabled = deny.disabled = false
    }
  }
  revokeGrant.addEventListener('click', async () => {
    if (!clientId) return
    revokeGrant.disabled = true
    try {
      const {error} = await client.auth.oauth.revokeGrant({clientId})
      if (error) throw error
      await client.auth.signOut({scope:'local'}).catch(() => undefined)
      clientId = undefined
      revokePanel.hidden = true
      status.textContent = 'Collegamento revocato. Puoi chiudere questa pagina.'
    } catch {
      revokeGrant.disabled = false
      status.textContent = 'Revoca non riuscita. Riprova o chiudi la pagina.'
    }
  })
  approve.addEventListener('click',() => void complete(true))
  deny.addEventListener('click',() => void complete(false))
}
