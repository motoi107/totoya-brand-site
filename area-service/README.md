# TOTOYA neighborhood analytics

## Google search

The dashboard at /analytics/ can read a Search Console queries CSV locally. The default property is https://www.totoyahawaii.com/. A user with access to the property can also open Search Console directly.

To enable the dashboard's Google sign-in, set the public Google OAuth web client identifier in analytics/google-config.mjs. Enable the Search Console API in the same Google project and authorize https://www.totoyahawaii.com as a JavaScript origin (include the apex only if also serving there). Operators may override the public client identifier under the dashboard's Google connection settings. The read-only access token stays in memory. Queries are grouped across date, query, search country, device and destination page, in Pacific time. Google omits some queries. CSV reports contain only the dimensions in the exported query table.

## Opt-in visits by area

The production collector is the totoya-area function in the Funergy Growth OS Production Supabase project. Its client address is defined in analytics/region-service.mjs. The original analytics database continues to serve pageviews, conversions and historical reports independently. The earlier optional Cloudflare D1 adapter (handler.mjs and areas.sql) is retained for reference.

GET /ready issues a short-lived token. Only the two official TOTOYA site origins may submit a classified location with the token. The nearest-shop interface requests location when the visitor selects the lookup, and reports an area only after separate opt-in. GPC, Do Not Track and the site analytics opt-out disable collection. The browser uses a fixed local copy of the island-wide boundary dataset. POST /visit accepts the existing session UUID and an enumerated result, with numeric board and subdistrict codes for a reliable district match. The collector hashes the session ID before persistence and maintains separate geographic aggregates. A repeat in the same session does not create a second visit. Geographic coordinates are never included in the report request.

GET /report supports today, yesterday, 7, 30 and 90, using Honolulu time. Report counts are opt-in sessions. Original analytics visitors cannot be used as a coverage denominator in the independent region report. Uncertain and outside results have no district code. Small and complementary groups can be withheld. Sessions predating collection have no retrospective district assignment. Production smoke tests use read endpoints, with test visits restricted to fixtures.

Boundaries and subdistrict names come from Honolulu Land Information System, City and County of Honolulu, AdministrativePolitical/FeatureServer/5. The bundled GeoJSON contains 128 WGS84 features (simplification 0.00008°, precision 5 decimals), retrieved November 28, 2026. The classifier allows another 12 m of boundary uncertainty. Official source https://services.arcgis.com/tNJpAOha4mODLkXz/arcgis/rest/services/AdministrativePolitical/FeatureServer/5

Run the area regression checks with Node 24 or newer.

    node --test area-service/areas.test.mjs
