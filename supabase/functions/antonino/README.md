# Antonino editorial MCP

Endpoint after approved deployment: `https://cmcsbartuhsbruzqccfx.supabase.co/functions/v1/antonino`.
The function must have `verify_jwt = false` at the gateway; OAuth middleware verifies the bearer token and permits unauthenticated discovery. Enable Supabase Auth OAuth 2.1, configure an accessible consent route, approve a dedicated account and client grant, then connect the HTTPS URL in ChatGPT's custom MCP connector settings. This repository does not enable any of those production settings.

Every tool uses the caller's Auth JWT and RLS. The role table is set by the owner after approval, never by this function. Revocation: disable that role and revoke the OAuth grant/session. No secret belongs in project instructions or this repository. A generated original must be archived in the authorised photo folder before the two WebP derivatives are uploaded, and publication follows Tommaso's review.

The consent page is built at `https://ricette.oltrarnocollection.it/oauth/consent/` (configure the exact path in Auth). Authorisation is explicit on that screen. Run the F4 SQL migration against a disposable stack and a restored snapshot before proposing a production migration. Deploy with `supabase functions deploy antonino --no-verify-jwt` only after approval; the function verifies OAuth JWTs itself. The production database, Auth OAuth server, Pages and client connection are deliberately untouched by this branch.
