import assert from 'node:assert/strict'
import { ImageMagick, MagickColors, MagickFormat, MagickImageInfo, MagickReadSettings } from 'npm:@imagemagick/magick-wasm@0.0.46'
import { handler } from '../supabase/functions/antonino/index.ts'
import { downloadPhoto, imageType, initializePhotos, isFileOrigin, makeDerivatives } from '../supabase/functions/antonino/photos.ts'

Deno.test('MCP discovery, tool descriptors and OAuth challenge follow the public gateway', async () => {
  Deno.env.set('SUPABASE_PUBLIC_URL','https://fixture.example')
  Deno.env.set('SUPABASE_FUNCTION_SLUG','antonino')
  const internal = 'http://gateway.local/antonino'
  const publicUrl = 'https://fixture.example/functions/v1/antonino'

  async function mcp(method: string, params: unknown = {}) {
    const response = await handler(new Request(internal,{
      method:'POST',
      headers:{accept:'application/json, text/event-stream','content-type':'application/json','mcp-protocol-version':'2025-11-25'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
    }))
    const raw = await response.text()
    assert.equal(response.status,200,raw)
    const json = response.headers.get('content-type')?.startsWith('text/event-stream')
      ? raw.split('\n').find(line => line.startsWith('data: '))?.slice(6)
      : raw
    assert.ok(json)
    return JSON.parse(json).result
  }

  const metadataResponse = await handler(new Request(internal + '/oauth-protected-resource'))
  assert.equal(metadataResponse.status,200)
  const metadata = await metadataResponse.json()
  assert.equal(metadata.resource,publicUrl)
  assert.deepEqual(metadata.authorization_servers,['https://fixture.example/auth/v1'])

  const initialization = await mcp('initialize',{
    protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'isolated-test',version:'1.0.0'},
  })
  assert.equal(initialization.serverInfo.name,'antonino-ricettario')
  const {tools} = await mcp('tools/list')
  assert.deepEqual(tools.find((tool: {name:string}) => tool.name === 'antonino_publish')._meta.ui.visibility,['app'])
  assert.deepEqual(tools.find((tool: {name:string}) => tool.name === 'antonino_upload_photo')._meta['openai/fileParams'],['file'])
  const unauthorized = await mcp('tools/call',{name:'antonino_search',arguments:{query:'caffè'}})
  assert.equal(unauthorized.isError,true)
  assert.equal(unauthorized._meta['mcp/www_authenticate'][0],
    'Bearer resource_metadata="' + publicUrl + '/oauth-protected-resource", scope="openid"')
  assert.ok(!unauthorized.structuredContent)
})

Deno.test('trusted file origin checks and real WebP derivatives preserve dimensions', async () => {
  assert.equal(isFileOrigin('http://files.oaiusercontent.com/photo'),false)
  assert.equal(isFileOrigin('https://files.oaiusercontent.com.untrusted.example/photo'),false)
  assert.equal(isFileOrigin('https://test@files.oaiusercontent.com/photo'),false)
  assert.equal(isFileOrigin('https://files.oaiusercontent.com/photo'),true)
  await initializePhotos()
  const original = ImageMagick.read(MagickColors.Goldenrod,1600,1200,image =>
    image.write(MagickFormat.Png,bytes => new Uint8Array(bytes)))
  const request: typeof fetch = async (_, options) => {
    assert.equal(options?.redirect,'error')
    assert.equal(options?.credentials,'omit')
    return new Response(original,{headers:{'content-type':'image/png'}})
  }
  const photograph = await downloadPhoto('https://files.oaiusercontent.com/photo',[],request)
  const {full,thumb} = await makeDerivatives(photograph)
  const shape = (bytes: Uint8Array) => {
    const info = MagickImageInfo.create(bytes,new MagickReadSettings({format:MagickFormat.WebP}))
    return [info.width,info.height]
  }
  assert.deepEqual(shape(full),[1440,1080])
  assert.deepEqual(shape(thumb),[480,360])
  assert.equal(imageType(full).mime,'image/webp')
  assert.deepEqual(shape((await makeDerivatives(full)).thumb),[480,360])
  assert.throws(() => imageType(full.subarray(0,full.length - 1)), /Formati originali/)
})
