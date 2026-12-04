# Yetari spec — Cameroon field conditions: weak networks, location, routing, languages

## 12. Cameroon field conditions: weak networks, location, language (and African expansion)
### 12.1 Field checklist (must always hold)
1. Every address = **GPS pin + landmark + quartier + reachable phone number** (contact name + phone, validated per country; can differ from the account holder). Orders with separate pickup and destination (parcels, rides, errands, seller COD) carry **separate pin, landmark, quartier and contact for each**.
2. **Manual pin placement** when GPS permission is denied, unavailable or inaccurate: the customer drags the pin on the map, searches a place/landmark, or picks a quartier; accuracy is shown ("précision ±80 m") and low accuracy prompts the user to adjust. Zone-only addresses where allowed (§16.23).
3. One-tap calling and navigation for partners and customers (§16.6, §16.23).
4. **Road routing, not straight lines** (§12.2), or explicit neighbourhood pricing (§16.16).
5. Always show **when a partner's location was last updated**; stale shown as stale (§9).
6. Tracking works with the **screen locked, Battery Saver on and the app in the background** (§12.3), and is tested that way.
7. **Light data use**: compressed/resized images (WebP, thumbnails in lists), **paginated catalogues and order lists** (cursor-based, e.g. 20 items per page), maps loaded only on screens that need them, no autoplay media, caching of static data, data-saver mode.
8. **Drafts and recovery**: carts, checkout, parcel/ride requests and onboarding forms are saved locally; if the app is killed or the network drops, the user resumes where they stopped. Partners mid-job reopen straight into the active job.
9. Clear difference between an **unsent draft** ("Brouillon — non envoyé") and a **confirmed** order/booking (server-confirmed, with order number). Never show payment success offline.
10. **Resync after reconnecting** (§12.4): never assume every live update arrived.
11. **Full translation** (§12.5) and **language chosen at sign-up, changeable anytime** (§12.8): errors, receipts, notifications, SMS, WhatsApp templates, emails, PDFs and support flows — not only menus.
12. Phone validation, currency, time zone, fees, taxes and providers **configured per country** (§3).
13. **Launch readiness checklist** completed before enabling rides, pharmacy or gas in any country/city (§12.6).

### 12.2 Routing
- `MapsProvider` exposes `route(origin, destination, mode)` and `routeMatrix(origins, destinations, mode)` returning road distance and duration. Candidates: Google Routes API (routes + route matrix), Mapbox, or self-hosted OpenStreetMap routing (OSRM/Valhalla) — chosen per country.
- **Verify local coverage** for each vehicle mode before relying on it (e.g. two-wheeler/motorbike routing may not be available everywhere; fall back to car or a tuned profile). Record which provider and mode were used in each quote.
- Fallback when routing fails: straight-line distance × configurable detour factor per city, flagged on the quote; or neighbourhood pricing (§16.16).
- Cache frequent routes/matrices to control cost; dispatch ranking (§16.18) uses route-matrix pickup times when available.

### 12.3 Background location tracking (rider and driver apps)
- Android: request foreground location first, explain why, then background location only if needed; run an **Android foreground service of type location** with a persistent notification ("Yetari — course en cours") during active jobs and while online; comply with current Android permission rules for foreground services and background location (and Google Play's location policy declaration).
- Ask the partner to exclude the app from battery optimisation, with a guided screen per common phone brand (Tecno, Infinix, itel, Samsung, Xiaomi) which aggressively kill background apps.
- Update rate adapts: frequent while on a job, slower when idle online, none when offline. Locations are batched and sent when the network returns, with original timestamps.
- Detect and report: permission revoked, GPS off, location not updated for X seconds → partner warning + stale display for customers/ops.
- **Test matrix** (documented in phase reports): screen locked, Battery Saver on, app in background, app swiped away, low-end phone (2 GB RAM), network drop and return, on at least 3 brands common in Cameroon.

### 12.4 Sync and recovery
- WebSocket/push are hints, not the source of truth. On app start, foreground, reconnect, or after a gap, the app **fetches the current state** from REST for active orders/rides/jobs.
- Server events carry a per-entity **version/sequence number**; clients ignore older versions and refetch when a gap is detected.
- Pending user actions queued offline are sent with their original idempotency keys; the UI shows each as pending until the server confirms or rejects.
- Partner apps: if a job was reassigned or cancelled while offline, the app shows that clearly on reconnect.

### 12.5 Translation coverage
- Every user-visible text goes through `packages/i18n`: UI, validation and API error messages (API returns error **codes**; apps translate them), push notifications, SMS, WhatsApp templates, emails, receipts and invoices (PDF), terms, support macros and AI support replies.
- Dates, times, numbers and currency formatted per locale and country time zone (e.g. "12 500 FCFA").
- CI check: no missing keys in any enabled language; new countries add languages by adding files, not code.

### 12.6 Launch readiness checklist (per country and city, per service)
A `ServiceLaunchChecklist` must be completed and signed off by an Owner/Country manager before the feature switch (§16.29) can be turned on for **rides, pharmacy, gas** (and any future regulated service). Items include: legal confirmation (licences, permits, insurance) with documents attached; eligibility rules and GOVERNMENT rules configured (§16.5.1); partner pharmacies/gas depots/drivers approved in sufficient numbers; pricing and fees configured; restricted areas drawn; support and safety procedures ready; payment providers able to serve the service. The switch is blocked until all items are checked; sign-off is audited.

### 12.8 Language choice and additional languages
**Choosing and changing the language**
- **At sign-up / first launch**, the first screen asks the language (Français · English, plus any other enabled language), pre-selected from the phone's language if supported, otherwise the country default (French for Cameroon). The same choice exists on the shared payment page (§16.53) and on the web.
- **Change at any time** in Settings → Langue / Language in **all five products** (Client, Rider, Driver, YETARI Partner app and web, Admin); the change applies **immediately**, without reinstalling or restarting.
- The choice is saved in the user's profile on the server (`preferredLanguage`), so **notifications, SMS, WhatsApp templates, e-mails, receipts/PDFs, support replies and AI assistant answers** follow it on every device. Each staff member and partner employee has their own language.
- Before sign-in, the choice is stored on the device; after sign-in it syncs to the profile.
- Customer-facing content written by partners (menus, product names, hotel descriptions) is shown in the user's language **if the partner provided it**, otherwise in the language available, with no false translation claim. Optional AI translation drafts for partners must be **reviewed by the partner** and may be labelled "Traduction automatique".
- Support cases are routed to agents speaking the customer's language when available.

**Supported languages**
- Launch: **French (default)** and **English**.
- Prepared for addition: **Portuguese** and **Spanish** (e.g. for Equatorial Guinea, São Tomé and Príncipe, Angola, Mozambique, Guinea-Bissau, Cabo Verde and diaspora users), and later others — each with regional variants where needed (e.g. `pt-PT` / `pt-BR`, `es-ES` / `es-419`).
- Adding a language = adding translation files + enabling it in the country configuration (§3) from the admin; **no code change**.
- A language can be enabled for users only when: **100 % of keys translated** (CI check), professional review done (especially legal texts, payment and health screens), WhatsApp templates approved in that language (§16.34), date/number/currency formats configured, layouts tested without truncation (§2B.5).
- Fallback if a key is ever missing at runtime: country default language, never a raw key; missing keys are reported to the team.
- Right-to-left languages (Arabic) are not supported at launch; adding them later requires a layout review.

### 12.7 Weak-network behaviour (summary)
- Drafts saved locally; "not sent" vs "confirmed" clearly labelled.
- Last known state shown with its timestamp when offline.
- Never display payment success offline.
- Retries reuse the original idempotency key.
