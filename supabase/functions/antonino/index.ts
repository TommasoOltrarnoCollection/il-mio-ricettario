import { createMcpHandler, McpServer, type CallToolResult } from 'npm:@modelcontextprotocol/server@2.4.0'
import { withOAuthProtectedResource, createSupabaseContext } from 'npm:@supabase/server@1.10.0'
import { z } from 'npm:zod@4.3.6'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'
import { Buffer } from 'node:buffer'
import { checksum, downloadPhoto, imageType, makeDerivatives } from './photos.ts'
import { reviewHtml, reviewMime, reviewUri } from './review.ts'

const publicSite = 'https://ricette.oltrarnocollection.it'
const fileHosts = (Deno.env.get('ANTONINO_FILE_HOSTS') || '').split(',').map(host => host.trim()).filter(Boolean)
const securitySchemes = [{type:'oauth2',scopes:['openid']}]
const modelTool = {securitySchemes}
const previewTool = {...modelTool,ui:{resourceUri:reviewUri}}
const onlyApp = {...modelTool,ui:{visibility:['app']},'openai/widgetAccessible':true,'openai/visibility':'private'}
const uuid = z.uuid()
const revision = z.number().int().positive().max(2147483647)
const outputSchema = z.object({result:z.json()})
const useFile = z.strictObject({
  download_url:z.url().max(4096), file_id:z.string().min(1).max(200),
  mime_type:z.string().max(100).optional(),file_name:z.string().max(300).optional(),
})
const photoPath = /^[a-f0-9-]{36}\/[a-z0-9_/-]+\.(?:jpg|jpeg|png|webp|avif)$/
const photoAlt = z.string().trim().min(2).max(350)
const photoInfo = z.object({
  object_path:z.string().max(250).regex(photoPath),
  provenance:z.enum(['real','generated']),alt_it:photoAlt,alt_en:photoAlt,
  sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  original_sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  ordinal:z.number().int().nonnegative().optional(),
})
const locale = z.object({
  title:z.string().trim().min(2).max(250),description:z.string().max(12000).optional(),
  sections:z.array(z.object({heading:z.string().min(1).max(300),level:z.number().int().min(1).max(6),raw:z.string().max(40000)})).max(100),
  markdown:z.string().max(150000).optional(),translation_state:z.enum(['pending','reviewed']).optional(),
})
const draft = z.object({
  slug:z.string().min(2).max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  category:z.enum(['antipasti','zuppe-minestre','primi','secondi','contorni','pane-schiacciata','marinature','dessert']),
  base_yield:z.number().positive().max(5000).nullable().optional(),
  yield_unit:z.string().max(60).nullable().optional(),difficulty:z.number().int().min(1).max(5).nullable().optional(),
  metadata:z.record(z.string().max(60),z.string().max(30000)).optional(),
  it:locale,
  en:locale.optional(),
  ingredients:z.array(z.object({
    ordinal:z.number().int().nonnegative(),group_it:z.string().max(300).optional(),group_en:z.string().max(300).optional(),
    text_it:z.string().trim().min(1).max(1500),text_en:z.string().max(1500).optional(),
    quantity:z.number().nonnegative().nullable().optional(),
    unit:z.string().max(60).nullable().optional(),scalable:z.boolean().optional(),
  })).min(1).max(250),
  links:z.array(z.object({ordinal:z.number().int().nonnegative(),target_recipe_id:uuid.nullable().optional(),
    target_title_it:z.string().trim().min(1).max(350)})).max(100).optional(),
  photos:z.array(photoInfo).max(16).optional(),
})
type Supabase = SupabaseClient
type Json = z.infer<ReturnType<typeof z.json>>

class EditorialError extends Error {}

function toolError(message: string): CallToolResult {
  return {isError:true,content:[{type:'text',text:message}]}
}
function result(value: Json, message?: string, metadata?: Record<string,Json>): CallToolResult {
  return {content:[{type:'text',text:message || JSON.stringify(value)}],
    structuredContent:{result:value},...(metadata ? {_meta:metadata} : {})}
}
const annotations = (readOnlyHint: boolean, openWorldHint = false) => ({
  readOnlyHint,destructiveHint:false,openWorldHint,idempotentHint:true,
})

async function rpc(client: Supabase, action: string, input: Record<string,unknown>) {
  const {data,error} = await client.rpc('editorial',{p_action:action,p_input:input})
  if (error) {
    const coded: Record<string,string> = {
      '23505':'Titolo, slug o fotografia già presenti. Cerca la ricetta e controlla i riferimenti.',
      '42501':'Accesso editoriale, autorizzazione o approvazione mancanti.',
    }
    const message = coded[error.code] ||
      (['PT409','PT404','22023'].includes(error.code) ? error.message :
       'Richiesta editoriale non completata. Riapri la bozza e controlla lo stato prima di ritentare.')
    throw new EditorialError(message)
  }
  return data
}

async function proposalResult(client: Supabase, proposal: Record<string, unknown>) {
  const {approval, ...data} = proposal
  const document = data.document as {photos?: Array<z.infer<typeof photoInfo>>} | undefined
  const photos = document?.photos ?? []
  const photoRequired = data.status === 'draft' && data.recipe_id === null && !photos.length
  const paths = photos.filter(photo => !photo.object_path.endsWith('/full.webp') ||
    !photos.some(other => other.object_path === photo.object_path.replace(/full\.webp$/,'thumb.webp')))
  const previews: Array<{src:string,alt:string}> = []
  let previewUnavailable = false
  if (approval) {
    for (const photo of paths) {
      const {data:blob,error} = await client.storage.from('recipe-photos').download(photo.object_path)
      if (error || !blob || blob.size > 400000 || !/^image\/(?:jpeg|png|webp|avif)$/.test(blob.type)) {
        previewUnavailable = true
        break
      }
      previews.push({src:'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64'),alt:photo.alt_it})
    }
  }
  const message = photoRequired
    ? 'Bozza salvata. Mostra una foto in chat e attendi l’approvazione prima di caricarla.'
    : data.status === 'draft'
      ? 'Bozza salvata. Esamina questa versione e usa il pulsante Approva e pubblica.'
      : 'Stato della proposta: ' + data.status + '.'
  return result(z.json().parse(data),message,{
    ...(typeof approval === 'string' && !previewUnavailable && !photoRequired ? {approval} : {}),
    previews,previewUnavailable,photoRequired,
  })
}


async function publicReceipt(proposal: Record<string,unknown>) {
  const document = proposal.document as {slug:string;photos?:Array<{object_path:string}>}
  const slug = encodeURIComponent(document.slug)
  const url = publicSite + '/#recipe/' + slug
  const origin = Deno.env.get('SUPABASE_URL') || ''
  const key = Deno.env.get('ANTONINO_PUBLIC_KEY') || ''
  let verified = false
  try {
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) throw new Error()
    const endpoint = new URL('/rest/v1/recipes',origin)
    endpoint.searchParams.set('select','id,slug,revision,status,recipe_texts(locale,translation_state),recipe_photos(object_path)')
    endpoint.searchParams.set('id','eq.' + proposal.recipe_id)
    endpoint.searchParams.set('status','eq.published')
    const options = {headers:{apikey:key},redirect:'error' as const,cache:'no-store' as const,signal:AbortSignal.timeout(8000)}
    const response = await fetch(endpoint,options)
    const [row] = response.ok ? await response.json() : []
    if (row?.slug === document.slug && row?.revision === proposal.revision &&
        ['it:original','en:reviewed'].every(expected =>
          row.recipe_texts?.some((text: {locale:string,translation_state:string}) => text.locale + ':' + text.translation_state === expected))) {
      const paths = (document.photos ?? []).map(photo => photo.object_path)
      const checks = await Promise.all(paths.map(async path => {
        if (!row.recipe_photos?.some((photo: {object_path:string}) => photo.object_path === path)) return false
        const photo = await fetch(new URL('/storage/v1/object/authenticated/recipe-photos/' + path,origin),options)
        await photo.body?.cancel()
        return photo.ok && /^image\//.test(photo.headers.get('content-type') || '')
      }))
      const page = await fetch(publicSite + '/', {cache:'no-store',redirect:'error',signal:options.signal})
      const html = page.ok ? await page.text() : ''
      verified = /<meta name="ricettario-editorial" content="1">/.test(html) && checks.every(Boolean)
    }
  } catch { /* Publication receipt remains authoritative even if public verification must be retried. */ }
  return {proposal_id:String(proposal.proposal_id),recipe_id:String(proposal.recipe_id),
    status:String(proposal.status),revision:Number(proposal.revision),url,verified}
}

async function uploadPhoto(client: Supabase, input: {file:z.infer<typeof useFile>;upload_id:string;provenance:'real'|'generated';alt_it:string;alt_en:string}) {
  await rpc(client,'access',{})
  const {data:folder,error} = await client.rpc('photo_upload_folder')
  if (error || !uuid.safeParse(folder).success) throw new EditorialError('Cartella editoriale non disponibile.')
  let original, kind, variants
  try {
    original = await downloadPhoto(input.file.download_url,fileHosts)
    kind = imageType(original)
    variants = await makeDerivatives(original)
  } catch (error) {
    const known = error instanceof Error && /^(Usa |File ChatGPT |Foto non |Dimension[ei] |Formati )/.test(error.message)
    throw new EditorialError(known ? (error as Error).message : 'Non riesco a elaborare questa immagine PNG, JPEG o WebP.')
  }
  const originalSha = await checksum(original)
  const key = await checksum(new TextEncoder().encode(input.upload_id + ':' + originalSha))
  const path = folder + '/editorial-' + key + '/'
  const bucket = client.storage.from('recipe-photos')
  const files = [
    {path:path + 'original.' + kind.extension,bytes:original,mime:kind.mime},
    {path:path + 'full.webp',bytes:variants.full,mime:'image/webp'},
    {path:path + 'thumb.webp',bytes:variants.thumb,mime:'image/webp'},
  ]
  const hashes: string[] = []
  for (const file of files) {
    await bucket.upload(file.path,file.bytes,{contentType:file.mime,upsert:false,cacheControl:'0'})
    // An upload may have already committed. Verify all bytes before returning an attachment.
    const expected = await checksum(file.bytes)
    const {data:readback,error:readError} = await bucket.download(file.path)
    if (readError || !readback || readback.size !== file.bytes.byteLength ||
        await checksum(new Uint8Array(await readback.arrayBuffer())) !== expected) {
      throw new EditorialError('Caricamento non verificato. Riprova con lo stesso identificativo della foto.')
    }
    hashes.push(expected)
  }
  return {original_sha256:originalSha,photos:files.slice(1).map((file,index) => ({
    object_path:file.path,provenance:input.provenance,alt_it:input.alt_it,alt_en:input.alt_en,sha256:hashes[index + 1],original_sha256:originalSha,
  }))}
}

function createEditor(client: Supabase | undefined, challenge: string) {
  const server = new McpServer({name:'antonino-ricettario',version:'1.0.0'})
  server.registerResource('revisione',reviewUri,{mimeType:reviewMime}, async uri => ({
    contents:[{uri:uri.href,mimeType:reviewMime,text:reviewHtml,
      _meta:{ui:{csp:{connectDomains:[],resourceDomains:[]},domain:publicSite,prefersBorder:true}}}],
  }))
  const authorized = <T>(handler: (client:Supabase,input:T) => Promise<CallToolResult>) => async (input:T) => {
    if (!client) return {...toolError('Collega il profilo editoriale del Ricettario.'),
      _meta:{'mcp/www_authenticate':[challenge]}}
    try { return await handler(client,input) }
    catch (error) { return toolError(error instanceof EditorialError ? error.message : 'Operazione non verificata. Rileggi lo stato prima di riprovare.') }
  }

  server.registerTool('antonino_search',{
    title:'Cerca ricette',description:'Cerca per titolo, slug o ingrediente in italiano e inglese. Cerca sempre prima di creare una ricetta.',
    inputSchema:z.object({query:z.string().max(120)}),outputSchema,annotations:annotations(true),_meta:modelTool,
  },authorized(async (client,input) => result(await rpc(client,'search',input))))

  server.registerTool('antonino_get',{
    title:'Leggi ricetta',description:'Leggi ricetta e revisione corrente. Riusa la struttura e i contenuti restituiti per preparare una modifica.',
    inputSchema:z.object({recipe_id:uuid}),outputSchema,annotations:annotations(true),_meta:modelTool,
  },authorized(async (client,input) => result(await rpc(client,'get',input))))

  server.registerTool('antonino_revisions',{
    title:'Consulta revisioni',description:'Elenca le revisioni pubblicate. Usa before per leggere quelle più vecchie.',
    inputSchema:z.object({recipe_id:uuid,before:revision.optional()}),outputSchema,annotations:annotations(true),_meta:modelTool,
  },authorized(async (client,input) => result(await rpc(client,'revisions',input))))

  server.registerTool('antonino_pending',{
    title:'Trova bozze',description:'Elenca le bozze editoriali in attesa di revisione.',
    inputSchema:z.object({}),outputSchema,annotations:annotations(true),_meta:modelTool,
  },authorized(async (client,input) => result(await rpc(client,'pending',input))))

  server.registerTool('antonino_upload_photo',{
    title:'Carica foto privata',description:'Carica solo dopo che l’utente ha approvato esplicitamente la singola foto mostrata in chat. Accetta un PNG, JPEG o WebP allegato in chat o selezionato dalla Libreria e crea due WebP. Attendi la ricevuta e inserisci entrambi i record photos nella bozza. Usa lo stesso upload_id nei retry, un nuovo ID per una nuova fotografia.',
    inputSchema:z.object({file:useFile,upload_id:uuid,provenance:z.enum(['real','generated']),alt_it:photoAlt,alt_en:photoAlt}),
    outputSchema,annotations:annotations(false),_meta:{...modelTool,'openai/fileParams':['file']},
  },authorized(async (client,input) => result(await uploadPhoto(client,input))))

  server.registerTool('antonino_stage',{
    title:'Prepara bozza bilingue',description:'Salva una proposta privata immutabile. Per modificare usa recipe_id e expected_revision correnti. Riutilizza proposal_id solo per un retry identico. Mostra adesso la scheda di revisione.',
    inputSchema:z.object({proposal_id:uuid,recipe_id:uuid.optional(),expected_revision:revision.optional(),document:draft}),
    outputSchema,annotations:annotations(false),_meta:previewTool,
  },authorized(async (client,input) => proposalResult(client,await rpc(client,'stage',input))))

  server.registerTool('antonino_proposal',{
    title:'Apri bozza e verifica stato',description:'Mostra la proposta e la scheda di revisione. Se è pubblicata restituisce la verifica anonima del catalogo e delle foto.',
    inputSchema:z.object({proposal_id:uuid}),outputSchema,annotations:annotations(true),_meta:previewTool,
  },authorized(async (client,input) => {
    const proposal = await rpc(client,'proposal',input)
    return proposal.status === 'published' ? result(await publicReceipt(proposal)) : proposalResult(client,proposal)
  }))

  server.registerTool('antonino_restore',{
    title:'Prepara un ripristino',description:'Prepara una bozza recuperando la versione indicata. La versione corrente resta online fino all’approvazione di quella bozza.',
    inputSchema:z.object({proposal_id:uuid,recipe_id:uuid,revision,expected_revision:revision}),
    outputSchema,annotations:annotations(false),_meta:previewTool,
  },authorized(async (client,input) => proposalResult(client,await rpc(client,'restore',input))))

  server.registerTool('antonino_discard',{
    title:'Ritira una bozza',description:'Ritira la bozza specificata su richiesta. Lo storico e la ricetta pubblicata restano disponibili.',
    inputSchema:z.object({proposal_id:uuid}),outputSchema,annotations:annotations(false),_meta:modelTool,
  },authorized(async (client,input) => proposalResult(client,await rpc(client,'discard',input))))

  server.registerTool('antonino_publish',{
    title:'Approva e pubblica',description:'Azione riservata al pulsante della scheda. Pubblica esattamente la versione privata mostrata.',
    inputSchema:z.object({proposal_id:uuid,approval:uuid}),outputSchema,
    annotations:annotations(false,true),_meta:onlyApp,
  },authorized(async (client,input) => {
    const proposal = await rpc(client,'publish',input)
    return result(await publicReceipt(proposal))
  }))
  return server
}

export const handler = withOAuthProtectedResource({},async (request,context) => {
  let client:Supabase | undefined
  if (request.headers.has('authorization')) {
    const {data} = await createSupabaseContext(request,{auth:'user'})
    client = data?.supabase
  }
  const challenge = 'Bearer resource_metadata="' + context.oauthProtectedResource.resourceMetadataUrl + '", scope="openid"'
  return await createMcpHandler(() => createEditor(client,challenge),{maxRequestBodySize:550000}).fetch(request)
})

if (import.meta.main) Deno.serve(handler)
