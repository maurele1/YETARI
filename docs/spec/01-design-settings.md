# Yetari spec — Visual identity and Settings

## 2B. Visual identity — YETARI
Elegant, modern and welcoming, built on three main colours: **midnight blue, white and warm gold**. Implemented once as **design tokens** in `packages/ui` (theme for React Native) and shared with the admin/partner web (Tailwind config) — no hard-coded colours, fonts or spacing in screens.

### 2B.1 Palette (tokens)
| Token | Hex | Use |
|---|---|---|
| `brand.navy` | #102A43 | Logo, headers, navigation, brand elements |
| `brand.gold` | #E4B95B | Primary buttons, active selection, small highlights |
| `surface.card` | #FFFFFF | Cards for services, products, orders, bookings |
| `surface.background` | #F5F7FA | General screen background |
| `text.primary` | #162B40 | Titles, prices, amounts, important information |
| `text.secondary` | #526477 | Descriptions, secondary information |
| `status.success` | #146C54 | Payment succeeded, order completed, booking confirmed |
| `status.error` | #B42318 | Errors, cancellations, alerts |

**Contrast rules (checked, WCAG AA)**: navy text on gold 7.9:1 ✓ · white on navy 14.6:1 ✓ · primary text on white 14.4:1 ✓ · secondary text on white 6.1:1 / on background 5.7:1 ✓ · white on green 6.4:1 ✓ · white on red 6.6:1 ✓. **Gold on white is only 1.8:1 ✗** → never use gold for text, thin icons or status meaning on white/light backgrounds; gold is used as a **filled button with navy text**, as an accent on navy, or as a decorative line/badge background with navy text. A CI check validates token pairs against these contrast rules.

### 2B.2 General style
- Mostly light backgrounds, **white cards slightly rounded** (e.g. radius 12–16), discreet shadows, generous spacing (4/8-point spacing scale).
- **Inter** font, bundled in the apps (not loaded from the internet), Latin subset incl. French accents; clear hierarchy (large titles, readable body ≥ 14–16 sp), supports system font scaling (§18.11 accessibility).
- **Gold buttons have navy text; navy areas have white text.**
- **One clearly identifiable primary action per screen**: Commander, Réserver, Confirmer or Payer (gold button). Secondary actions are outlined or text buttons.
- Simple, consistent icon set (one library), with **labels** whenever the meaning could be ambiguous.
- **Every status is identifiable by text or icon in addition to colour** (never colour alone).
- Use gold **sparingly** to keep its impact (primary action and small highlights only).
- Discreet animations only; respect the system "reduce motion" setting.

### 2B.3 Main screens
- **Home (Customer)**: navy header with personalised greeting, location and search; categories as white cards — Repas, Courses, Trajets, Hôtels, Santé, Techniciens and other **enabled** services (driven by module switches, §16.52).
- **Restaurants and shops**: optimised, attractive photos; visible prices; essential info easy to compare (time, fees, rating); gold **Commander** button.
- **Services and bookings**: simple calendar, availability clearly shown, detailed price, gold **Réserver** button.
- **Invoices and payments**: beneficiary, purpose, fee details and total clearly shown (§16.31); payment methods, then **« Faire payer par un proche »** (§16.53).
- **Navigation**: icons with their names; clear indication of the active section.
- **Statuses**: success in green with check icon and text, errors/cancellations in red with icon and text, pending in navy/secondary with clock icon and text.

### 2B.4 Consistency across the five products
Same identity on **YETARI Client, YETARI Rider, YETARI Driver, YETARI Partner (app + web portal) and YETARI Admin**, each with its own emphasis:
- **Client**: discovery and images.
- **Rider and Driver**: legibility of missions, routes and actions — large text and buttons, high contrast, usable outdoors in sunlight and with one hand; no decorative content on active job screens.
- **Partner and Admin**: clarity of operations, tables and financial information — dense but readable tables, aligned amounts, clear filters.
- Product names in stores and app icons: "YETARI", "YETARI Rider", "YETARI Driver", "YETARI Partner"; logo to be supplied by the founder (navy/gold/white), with variants for light and dark backgrounds and the app icon.

### 2B.5 Performance and adaptation
- All layouts tested in **French and English** (French texts are often longer: no truncated buttons or labels).
- Optimised images (WebP, sizes per screen, lazy loading, §12.1), discreet animations, no heavy effects — smooth on modest Android phones and weak connections.
- The quality impression comes from **consistency, legibility and presentation quality**, not from visual effects.

## 2C. Settings ("Paramètres") — present in every product and for every user category
Every product has a **Paramètres / Settings** entry in its main navigation, with the same structure and design (§2B). Settings that matter across devices are saved on the server; device-only settings (e.g. data saver) stay on the device. Sensitive changes (payout account, phone, PIN, 2FA, staff permissions) require step-up verification and are audited (§16.11, §16.35). Every screen in fr/en and any enabled language (§12.8).

### 2C.1 Common to all users (all five products)
- **Profil**: name, photo, phone (verified change, §16.35), e-mail.
- **Langue**: choose/change language, immediate effect (§12.8).
- **Notifications**: per type (orders/bookings, payments, safety, promotions, reminders) and per channel (push, SMS, WhatsApp, e-mail); quiet hours; marketing consent separate (§18.13.11). Safety and essential transactional messages cannot be fully disabled (explained on screen).
- **Sécurité**: sign-in methods (SMS/WhatsApp/e-mail code, PIN, §16.20), change PIN, trusted devices and active sessions with "log out everywhere", two-step verification (mandatory for staff and health partners).
- **Confidentialité et données**: what data is used and why, consents (location, camera, health-related, personalisation), download my data, **delete my account** (in-app, §16.13).
- **Affichage et accessibilité**: text size (follows system + in-app option), reduce motion, **économiseur de données** (low-data mode, §12.1), theme options if added later.
- **Aide et support**: help centre, contact support (chat, WhatsApp, phone with hours), report a problem, safety information.
- **Légal**: terms, privacy policy, licences; version accepted and date.
- **À propos**: app version, minimum-version notice (§16.12), country/city selected.
- **Déconnexion**.

### 2C.2 YETARI Client
- **Adresses enregistrées** (pin, landmark, quartier, contact, §2) and default address.
- **Moyens de paiement**: saved methods (tokens only), default method, **« Faire payer par un proche »** links I've shared (status, revoke, §16.53), family members I pay for (sponsor links, §16.17).
- **Préférences**: taste profile and dietary preferences/allergies (with consent), budget, household size, preferred fulfilment (§18.13); **personalisation on/off**, reset learned preferences; reminders (§18.13.7).
- **Trajets**: saved places (home, work), preferred vehicle class, women-driver preference where available (§17.9), trusted contacts for trip sharing and SOS.
- **Abonnements et avantages**: Pass, referral code, credits and deposits (§18.7, §16.32).
- **Entreprise**: linked corporate account and policies (§18.3).

### 2C.3 YETARI Rider (delivery)
- **Documents et éligibilité**: status of each document and rule, expiry dates, upload renewals, waivers shown (§16.5.1).
- **Véhicule** (type, capacity, equipment such as hot bag, §16.28) — changes require re-approval.
- **Compte de paiement** (mobile money/bank, protected change with cooling-off, §16.35); earnings statements.
- **Disponibilité**: preferred zones and hours, maximum distance, auto-go-offline time.
- **Espèces** (only shown if cash on delivery is enabled for the city, §7.9): current cash held, change float, remittance instructions (§8.2, §16.45).
- **Navigation**: preferred navigation app (Google Maps, Waze…).
- **Localisation et batterie**: permission status, guided battery-optimisation setup per phone brand (§12.3).
- **Sécurité**: emergency contact, SOS test, training status.
- **Formation**: completed and mandatory trainings.

### 2C.4 YETARI Driver (rides)
- Everything in 2C.3 that applies, plus: **Mode** Rides / Deliveries / Both if dual-role (§17.0); **Véhicules** (multiple vehicles, active vehicle, class, photos, documents); **Filtre destination** (§17.8); **Solde et rechargement** (commission owed, top-up, §17.7); ride preferences (accept scheduled rides, airport queue later); passenger-safety settings.

### 2C.5 YETARI Partner (app and web) — per partner space
- **Common**: organisation details (legal name, tax ID, verification status), branches/establishments, **staff and permissions** (owner/admin only, §16.15), payout account (protected), statements and tax invoices, **subscription status and upcoming rates** (§18A.5), notification sounds and channels for new orders/bookings, onboarding documents and expiry (§18A.10).
- **Merchant/store**: opening hours and holidays, store status (open/busy/paused), preparation times, pickup and dine-in settings per branch (§16.37.5), delivery zones served, minimum order, return policy, stock alerts, printing (receipt/kitchen ticket printer, if supported).
- **Hotel**: properties, room types, check-in/out times, confirmation mode (instant/request), policies (deposit, cancellation, ID), channel-manager connection (later).
- **Health**: establishment authorisation status, professionals and their verification status, services and slots, confirmation mode, appointment rules, staff roles (admin, receptionist, practitioner) with mandatory 2FA, data-processing agreement (§18A.12).
- **Technician**: skills and categories, service zones, working hours, rates (diagnostic, travel), certificates, probation status (§18A.13).

### 2C.6 YETARI Admin
- **Mes paramètres** (personal): profile, language, notifications, security/2FA, sessions.
- **Paramètres de la plateforme** (by permission): Rules center (§16.39), Pricing center (§16.38), module switches (§16.52), countries/cities/zones and maps (§3, §16.22), languages enabled per country (§12.8), payment providers and capabilities (§7.6), team access (§16.25), notification templates, legal texts versions, AI settings (§18.10.1), launch checklists (§12.6).
