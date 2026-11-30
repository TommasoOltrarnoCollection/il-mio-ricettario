# Brace ↔ recipe backend contract (candidate)

Use the project URL and **publishable** key in the browser. Never ship a
service-role key, database URL, author JWT, private conversion archive or
original Markdown in frontend assets. Anonymous reads require no sign-in.

| UI concern | API contract | Behavior |
| --- | --- | --- |
| Catalog | `GET /rest/v1/recipes?select=id,slug,category,base_yield,yield_unit,metadata,revision,recipe_texts(locale,title,description)&order=created_at.desc` | Anon RLS filters unpublished recipes. Select IT or EN by locale; fall back to IT only with an explicit translation indicator. |
| Detail | `GET /rest/v1/recipes?slug=eq.<encoded>&select=*,recipe_texts(*),recipe_ingredients(*),recipe_links(*),recipe_photos(*)&limit=1` | Sort ingredients, links and photos by `ordinal`. Markdown is content, not trusted HTML; sanitize rendering and links. Unknown slug → 404 view. |
| Scaling | `quantity * requested_yield / base_yield` only when `scalable=true` and `base_yield` is numeric. | Preserve original line and unit for nonnumeric, approximate and missing-yield entries. No inferred portions. |
| Photos | `GET /storage/v1/object/authenticated/recipe-photos/<encoded-path>` with publishable key, anon JWT/header. | Private bucket; no `/object/public/` URL. Fetch as blob for image display; IT/EN alt from `recipe_photos`. Do not cache drafts publicly. |
| Links | Resolve `target_recipe_id` to recipe slug; display `target_title_it` for unresolved targets. | Handle absent/unpublished target without exposing its draft. |
| Author save | `POST /rest/v1/rpc/save_recipe` with `p_document`, `p_expected_revision`, `p_publish`, `p_request_id`, authenticated user JWT. | Use the verified-save CLI or equivalent private editor. HTTP 409 means refresh/review conflict; never silently overwrite. Read back returned ID/revision/status. |

The `sections` JSON and complete `translated_markdown` carry original ordering
and bilingual prose; the frontend must preserve headings, tips, timing and
nutrition without manufacturing fields. `source_key`, `original_markdown`,
version snapshots and author ACL live in the private schema and are never
fetched by public clients. The frontend integration must test anonymous catalog,
detail, image download, language switch, link navigation, missing-yield scaling,
mobile keyboard/screen reader and absence of secrets in the production bundle.

The API shape is a candidate until F3 checks generated types against the
applied migration and records the exact deployed frontend/backend SHAs.
