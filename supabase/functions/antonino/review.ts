export const reviewUri = 'ui://antonino/revisione.html'
export const reviewMime = 'text/html;profile=mcp-app'

// The proposal is rendered with textContent, and only the host-provided bridge can call tools.
export const reviewHtml = String.raw`<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:15px system-ui;margin:0;padding:16px;color:var(--color-text-primary,inherit)}
h2{font-size:20px;margin:0 0 12px}
img{display:block;width:min(100%,480px);max-height:320px;object-fit:contain;object-position:left;border-radius:8px;margin:8px 0}
details{margin:12px 0} pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}
button{font:inherit;padding:9px 14px;border:1px solid currentColor;border-radius:8px;background:transparent;color:inherit}
</style>
</head>
<body>
<h2 id="title">Revisione della ricetta</h2>
<p id="info"></p>
<div id="photos"></div>
<details><summary>Testo e ingredienti in italiano</summary><pre id="it"></pre></details>
<details><summary>Testo e ingredienti in inglese</summary><pre id="en"></pre></details>
<p id="photo-status" role="status" hidden></p>
<button id="publish" type="button" disabled>Approva e pubblica</button>
<p id="status" role="status"></p>
<a id="link" hidden target="_blank" rel="noopener noreferrer">Apri la ricetta pubblicata</a>
<script>
const el = id => document.getElementById(id);
let proposal, approval, pending = false;
function languageText(document, lang) {
  const copy = document[lang] || {};
  const lines = (document.ingredients || []).map(i => {
    const title = i['text_' + lang];
    const quantity = i.quantity != null ? String(i.quantity) + ' ' + (i.unit || '') : '';
    return [i['group_' + lang], title, quantity].filter(Boolean).join(' · ');
  });
  const sections = (copy.sections || []).map(s => s.raw);
  const links = (document.links || []).map(item => item.target_title_it).filter(Boolean);
  return [copy.title, copy.description, copy.markdown, lines.join('\n'), sections.join('\n\n'),
    document.metadata?.info_raw, document.metadata?.nutrition_raw, links.join('\n')].filter(Boolean).join('\n\n');
}
function render(output, metadata) {
  proposal = output?.result;
  approval = metadata?.approval;
  if (!proposal?.document) return;
  const recipe = proposal.document;
  el('title').textContent = recipe.it?.title || 'Revisione della ricetta';
  el('info').textContent = [recipe.category, recipe.metadata?.portions_raw || [recipe.base_yield,recipe.yield_unit].filter(Boolean).join(' '),
    proposal.restored_from ? 'Ripristino della revisione ' + proposal.restored_from : null].filter(Boolean).join(' · ');
  for (const lang of ['it','en']) el(lang).textContent = languageText(recipe,lang);
  const photos = (metadata?.previews || []).filter(photo => /^data:image\/(?:jpeg|png|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(photo.src));
  el('photos').replaceChildren(...photos.map(photo => {
    const img = document.createElement('img'); img.src = photo.src; img.alt = photo.alt; return img;
  }));
  el('publish').disabled = !approval || proposal.status !== 'draft' || pending;
  const photoStatus = metadata?.photoRequired
    ? 'Mostra una foto in chat e attendi l’approvazione prima di caricarla.'
    : metadata?.previewUnavailable ? 'Anteprima fotografica indisponibile. Riapri la bozza prima di approvarla.' : '';
  el('photo-status').textContent = photoStatus;
  el('photo-status').hidden = !photoStatus;
}
function refresh() {
  const host = window.openai;
  if (!host) return;
  const envelope = host.toolResponseMetadata;
  const response = envelope?.mcp_tool_result ?? envelope?.call_tool_result;
  render(host.toolOutput ?? response?.structuredContent, response?._meta ?? envelope?._meta ?? envelope);
}
window.addEventListener('openai:set_globals',refresh);
refresh();
el('publish').addEventListener('click', async event => {
  if (!event.isTrusted || pending || !approval || !window.openai?.callTool) return;
  pending = true;
  el('publish').disabled = true;
  el('status').textContent = 'Pubblicazione in corso…';
  try {
    const response = await window.openai.callTool('antonino_publish', {proposal_id:proposal.proposal_id,approval});
    const result = response?.structuredContent?.result;
    if (!result || response.isError) throw new Error(response?.content?.[0]?.text || 'Esito da verificare riaprendo la bozza.');
    const url = new URL(result.url);
    if (url.protocol !== 'https:' || url.hostname !== 'ricette.oltrarnocollection.it' || !url.hash.startsWith('#recipe/')) throw new Error('Collegamento non valido.');
    el('status').textContent = result.verified ? 'Pubblicata e visibile nel catalogo.' : 'Pubblicazione registrata. Visibilità sul sito ancora da verificare.';
    el('link').href = url.href;
    el('link').hidden = !result.verified;
    approval = undefined;
    window.openai.sendFollowUpMessage?.({prompt:'Riporta la ricevuta della pubblicazione appena approvata. Verifica lo stato se il link non è ancora visibile.'});
  } catch (error) {
    el('status').textContent = error.message || 'Esito da verificare riaprendo la bozza.';
  } finally {
    pending = false;
    el('publish').disabled = !approval;
  }
});
</script>
</body></html>`
