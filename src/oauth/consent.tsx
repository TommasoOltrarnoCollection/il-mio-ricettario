import {useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {createClient} from '@supabase/supabase-js'
import {publicConfig} from '../data/catalog'
import '../styles/brace.css'

const config = publicConfig()
const authorizationId = new URLSearchParams(location.search).get('authorization_id')
const client = config ? createClient(config.url,config.key,{auth:{detectSessionInUrl:true,
  persistSession:true,autoRefreshToken:true}}) : null

function Consent() {
  const [email,setEmail] = useState('')
  const [details,setDetails] = useState<{client:{name:string};redirect_uri:string;scopes?:string[];scope?:string}|null>(null)
  const [signedIn,setSignedIn] = useState(false)
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(() => {
    if (!client || !authorizationId) {setNotice('Richiesta editoriale non valida.');return}
    let live = true
    async function refresh() {
      const {data:{user}} = await client!.auth.getUser()
      if (!live) return
      setSignedIn(!!user)
      if (!user) return
      // The editorial RPC rejects other signed-in accounts before any grant.
      const role = await client!.rpc('photo_upload_folder')
      if (role.error || !role.data) {setNotice('Questo account non ha accesso editoriale.');return}
      const {data,error} = await client!.auth.oauth.getAuthorizationDetails(authorizationId!)
      if (!live) return
      if (error || !data) {setNotice('Richiesta scaduta o non valida.');return}
      if ('redirect_url' in data) {location.assign(data.redirect_url);return}
      setDetails(data)
    }
    void refresh()
    const {data:{subscription}} = client.auth.onAuthStateChange(() => {void refresh()})
    return () => {live=false;subscription.unsubscribe()}
  },[])
  async function sendLink() {
    if (!client || !authorizationId || busy) return
    setBusy(true)
    try {
      const {error} = await client.auth.signInWithOtp({email,
        options:{emailRedirectTo:location.origin+location.pathname+location.search}})
      setNotice(error ? 'Impossibile inviare il collegamento di accesso.' : 'Controlla la tua email e apri il collegamento su questo dispositivo.')
    } finally {setBusy(false)}
  }
  async function decide(allow:boolean) {
    if (!client || !authorizationId || !details || busy) return
    setBusy(true)
    try {
      const {data,error} = allow ? await client.auth.oauth.approveAuthorization(authorizationId)
        : await client.auth.oauth.denyAuthorization(authorizationId)
      if (error || !data?.redirect_url) {setNotice('Autorizzazione non riuscita. Riprova.');return}
      location.assign(data.redirect_url)
    } finally {setBusy(false)}
  }
  const scopes = details?.scopes ?? details?.scope?.split(' ') ?? []
  return <main className="page-wrap" style={{maxWidth:620,margin:'10vh auto',padding:24}}>
    <h1>Accesso editoriale al Ricettario</h1>
    {!signedIn && client && authorizationId && <section><p>Accedi con l’account editoriale autorizzato.</p>
      <label>Email <input type="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} /></label>
      <button className="action primary" disabled={busy || !email.includes('@')} onClick={sendLink}>Invia collegamento</button></section>}
    {details && <section><p><strong>{details.client.name}</strong> chiede di collegarsi al tuo account editoriale.</p>
      <p>Destinazione: {details.redirect_uri}</p><p>Ambito: {scopes.join(', ') || 'Accesso autorizzato'}</p>
      <p>La connessione permette le operazioni editoriali consentite al tuo account, compresa la pubblicazione se abilitata.</p>
      <button className="action primary" disabled={busy} onClick={()=>void decide(true)}>Autorizza</button>{' '}
      <button className="action secondary" disabled={busy} onClick={()=>void decide(false)}>Rifiuta</button></section>}
    {notice && <p role="status">{notice}</p>}
  </main>
}

createRoot(document.getElementById('root')!).render(<Consent />)
