# Brace ↔ recipe backend contract (candidate)

Use the project URL and **publishable** key in the browser. Never ship a
service-role key, database URL, author JWT, private conversion archive or
original Markdown in frontend assets. Anonymous reads require no sign-in.

| UI concern | API contract | Behavior |
| --- | --- | --- |
| Catalog and detail | `GET /rest/v1/recipes` with `status=eq.published`, `order=id.asc`, an explicit column projection and nested text, ingredients, links and photos. The next page starts at `id=gt.<last-id>`. | Brace uses one catalog for both screens. Both languages must be present. The adapter sorts child rows by ordinal and displays an unknown-slug view for absent recipes. The exact projection is tested against generated local types. |
| Scaling | `quantity * requested_yield / base_yield` only when `scalable=true` and `base_yield` is numeric. | Preserve original line and unit for nonnumeric, approximate and missing-yield entries. No inferred portions. |
| Photos | `GET /storage/v1/object/authenticated/recipe-photos/<encoded-path>` with publishable key, anon JWT/header. | Private bucket; no `/object/public/` URL. Fetch as blob for image display; IT/EN alt from `recipe_photos`. Do not cache drafts publicly. |
| Links | Resolve `target_recipe_id` to the visible recipe slug. Unresolved references retain their source title. A resolved link to a draft becomes visible when its target is published. | Handle absent/unpublished target without exposing its draft. |
| Author photo folder | `POST /rest/v1/rpc/photo_upload_folder` with an enabled author session and an empty JSON object. | The returned UUID is the author’s persistent upload folder. Use a new opaque file name inside it. |
| Author save | `POST /rest/v1/rpc/save_recipe` with `p_document`, `p_expected_revision`, `p_publish`, `p_request_id`, authenticated user JWT. | Use the verified-save CLI or equivalent private editor. HTTP 409 means refresh/review conflict; never silently overwrite. Read back returned ID/revision/status. |

The `sections` JSON and complete `translated_markdown` carry original ordering
and bilingual prose; the frontend must preserve headings, tips, timing and
nutrition without manufacturing fields. `source_key`, `original_markdown`,
version snapshots and author ACL live in the private schema and are never
fetched by public clients. The frontend integration must test anonymous catalog,
detail, image download, language switch, link navigation, missing-yield scaling,
mobile keyboard/screen reader and absence of secrets in the production bundle.

The public recipe projection excludes editorial identity columns and the original
source hash. Both client SQL roles are denied direct access to those columns. For an authorized import the save receipt returns the checked SHA-256 from the private source.
The frontend contract test checks the actual projection, field types and
relationships on the locally migrated schema. See [the adapter](../src/data/catalog.ts)
and [the contract test](../scripts/qa/check-schema.mjs).
