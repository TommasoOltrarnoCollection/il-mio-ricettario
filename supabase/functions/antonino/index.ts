import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.0.0'
import { pipeline } from 'npm:@supabase/middleware@1'
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1'
import { z } from 'npm:zod@^4.3.6'

// No service key. Every operation runs under the verified OAuth user's RLS.
const id = z.string().uuid()
const checked = <T>(value: {data: T; error: {code?: string; message: string} | null}): T => {
  if (value.error) throw new Error(value.error.code ? `Editorial operation failed (${value.error.code})` : 'Editorial operation failed')
  return value.data
}
const result = (value: unknown) => ({content:[{type:'text' as const,text:JSON.stringify(value)}]})
const imageBytes = (base64: string): Uint8Array => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > 1_500_000)
    throw new Error('Invalid or oversized WebP')
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  if (bytes.length > 1_000_000 || String.fromCharCode(...bytes.slice(0,4)) !== 'RIFF' ||
      String.fromCharCode(...bytes.slice(8,12)) !== 'WEBP') throw new Error('Expected optimized WebP')
  return bytes
}

Deno.serve(pipeline(
  [withOAuthProtectedResource(), withSupabase({auth:'user'})],
  async (req, {supabase}) => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({name:'Antonino Ricettario',version:'1.0.0'})
      server.registerTool('list_recipes', {
        description:'Browse published recipes and drafts visible to this editor in stable pages.',
        inputSchema:z.object({after_id:id.optional(),limit:z.number().int().min(1).max(100).default(50)}),
        annotations:{readOnlyHint:true},
      }, async ({after_id,limit}) => {
        let query = supabase.from('recipes')
          .select('id,slug,revision,status,category,recipe_texts(locale,title)')
          .order('id',{ascending:true}).limit(limit)
        if (after_id) query = query.gt('id',after_id)
        return result(checked(await query))
      })
      server.registerTool('search_recipes', {
        description:'Search published recipes and drafts visible to this editor by title or slug. Use before creating.',
        inputSchema:z.object({query:z.string().min(2).max(100),limit:z.number().int().min(1).max(50).default(20)}),
        annotations:{readOnlyHint:true},
      }, async ({query,limit}) => {
        const escaped = query.replace(/[(),.*%\\]/g,' ').trim()
        const bySlug = checked(await supabase.from('recipes')
          .select('id,slug,revision,status,category,recipe_texts(locale,title)')
          .ilike('slug',`%${escaped}%`).limit(limit))
        const titles = checked(await supabase.from('recipe_texts')
          .select('recipe_id').ilike('title',`%${escaped}%`).limit(limit))
        const ids = [...new Set(titles.map(row => row.recipe_id))]
        const byTitle = ids.length ? checked(await supabase.from('recipes')
          .select('id,slug,revision,status,category,recipe_texts(locale,title)')
          .in('id',ids).limit(limit)) : []
        return result([...new Map([...bySlug,...byTitle].map(row => [row.id,row])).values()].slice(0,limit))
      })
      server.registerTool('read_recipe', {
        description:'Get the current complete editable document, status and revision, including source fields required for safe updates.',
        inputSchema:z.object({recipe_id:id}),annotations:{readOnlyHint:true},
      }, async ({recipe_id}) => result(checked(await supabase.rpc('editorial_document',{p_id:recipe_id}))))
      server.registerTool('read_staged_edit', {
        description:'Read my pending edit of a published recipe without changing the live publication.',
        inputSchema:z.object({recipe_id:id}),annotations:{readOnlyHint:true},
      }, async ({recipe_id}) => result(checked(await supabase.rpc('staged_recipe_edit',{p_id:recipe_id}))))
      server.registerTool('save_recipe', {
        description:'Save one new or existing bilingual recipe. Publication requires explicit user approval in the current conversation. Preserve the request UUID on retries; expected_revision prevents overwrites.',
        inputSchema:z.object({document:z.record(z.string(),z.unknown()),expected_revision:z.number().int().positive().nullable(),
          publish:z.boolean(),request_id:id}),
      }, async ({document,expected_revision,publish,request_id}) => {
        const saved = checked(await supabase.rpc('save_recipe',{
          p_document:document,p_expected_revision:expected_revision,p_publish:publish,p_request_id:request_id,
        }))
        return result(saved)
      })
      server.registerTool('stage_recipe_edit', {
        description:'Save an edit of an existing published recipe privately for review; does not change the live recipe.',
        inputSchema:z.object({recipe_id:id,document:z.record(z.string(),z.unknown()),
          expected_revision:z.number().int().positive(),request_id:id}),
      }, async ({recipe_id,document,expected_revision,request_id}) =>
        result(checked(await supabase.rpc('stage_recipe_edit',{p_id:recipe_id,p_document:document,
          p_expected_revision:expected_revision,p_request_id:request_id}))))
      server.registerTool('publish_staged_edit', {
        description:'Publish the exact staged edit only after the user has reviewed and approved its full text and photograph. Prevents stale revision overwrites.',
        inputSchema:z.object({recipe_id:id,stage_request_id:id,publish_request_id:id}),
      }, async ({recipe_id,stage_request_id,publish_request_id}) =>
        result(checked(await supabase.rpc('publish_staged_edit',{p_id:recipe_id,
          p_stage_request_id:stage_request_id,p_publish_request_id:publish_request_id}))))
      server.registerTool('upload_photo', {
        description:'Upload approved full and responsive thumbnail WebP to private Storage. Upload originals to the authorised photo archive separately. Attach returned full path to a recipe only after approval.',
        inputSchema:z.object({full_webp_base64:z.string(),thumb_webp_base64:z.string(),
          alt_it:z.string().min(5).max(300),alt_en:z.string().min(5).max(300),
          provenance:z.enum(['real','generated'])}),
      }, async ({full_webp_base64,thumb_webp_base64,alt_it,alt_en,provenance}) => {
        const full = imageBytes(full_webp_base64), thumb = imageBytes(thumb_webp_base64)
        const folder = checked(await supabase.rpc('photo_upload_folder'))
        if (typeof folder !== 'string' || !z.string().uuid().safeParse(folder).success)
          throw new Error('Editor photo access required')
        const prefix = `${folder}/${crypto.randomUUID()}`
        const options = {contentType:'image/webp',upsert:false,cacheControl:'3600'}
        checked(await supabase.storage.from('recipe-photos').upload(`${prefix}-thumb.webp`,thumb,options))
        checked(await supabase.storage.from('recipe-photos').upload(`${prefix}-full.webp`,full,options))
        return result({object_path:`${prefix}-full.webp`,thumbnail_path:`${prefix}-thumb.webp`,
          provenance,alt_it,alt_en})
      })
      server.registerTool('recipe_history', {
        description:'List accessible revisions without exposing other authors’ drafts.',
        inputSchema:z.object({recipe_id:id}),annotations:{readOnlyHint:true},
      }, async ({recipe_id}) => result(checked(await supabase.rpc('editorial_history',{p_id:recipe_id}))))
      server.registerTool('restore_recipe', {
        description:'Restore a prior revision after explicit user approval, with expected current revision and a durable request UUID.',
        inputSchema:z.object({recipe_id:id,target_revision:z.number().int().positive(),
          expected_revision:z.number().int().positive(),request_id:id}),
      }, async ({recipe_id,target_revision,expected_revision,request_id}) =>
        result(checked(await supabase.rpc('restore_recipe',{p_id:recipe_id,
          p_target_revision:target_revision,p_expected_revision:expected_revision,p_request_id:request_id}))))
      return server
    })
    return handler.fetch(req)
  },
))
