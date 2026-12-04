# Yetari spec — Services & Réservations (hotels, health, technicians)

## 18A. Services & Réservations — hotels, health appointments, technicians
Three new categories in the customer app under **Services & Réservations**. Each is an independent module with its own switch (§16.52): `hotels`, `healthAppointments`, `technicians` (plus per technician category). Health requires a signed launch checklist (§12.6). All rules of §2A, §4A, pricing (§16.38) and rules (§16.39) apply.

### 18A.1 Shared booking core
- `BookingCore`: customer, partner organisation/establishment/branch, category, requested time(s), confirmed time(s), price snapshot, fee snapshot, policy snapshot (cancellation, no-show, modification), status history, idempotency key, version. Specialisations: `HotelBooking`, `MedicalAppointment`, `TechnicianJob`.
- **Separate statuses**: business confirmation, payment(s), refund(s), customer booking fee, linked transport, partner subscription — never merged (§2A, rule 3).
- Partner modes: **instant confirmation** or **request → partner confirms** (per establishment). A booking is shown as confirmed only after the partner (or an authorised integration) confirms.
- Confirmation code identifiable by both sides; fr/en notifications at every status change; reminders.
- Linked transport offer (§16.37 mechanism, purposes `TO_HOTEL`, `TO_APPOINTMENT`) **only after confirmation**, optional, with its own quote, payment and status; Driver app receives only trips the customer explicitly confirmed.
- Rider app: hotel, health and technician bookings **never create deliveries automatically**.

### 18A.2 Hotels and stays
**Customer**: search partner hotels (city, area, dates, guests, price, amenities); view rooms, amenities, photos, conditions (check-in/out times, cancellation, deposit, children, ID required); choose arrival/departure dates, number of rooms and guests; see **total stay price** (nights × rate, taxes incl. any tourist tax configured, YETARI fee if enabled) before requesting; request or instantly book per hotel mode; receive confirmation code; modify/cancel per accepted conditions.
**Hotel (YETARI Partner)**: establishments and room types; photos and amenities; **availability per night per room type**; rates (per night, weekday/weekend, seasonal) and conditions; bookings, arrivals, departures, no-shows; payments and statements; staff permissions.
- **No double booking**: inventory per room type per night reserved **atomically** across all nights of the stay; availability only from the partner or an authorised integration (channel manager/PMS later, behind an interface).
- Payment models (per hotel, configurable): pay at hotel, or prepay/deposit through Yetari when legally and contractually allowed; amounts collected for the hotel go to `PARTNER_SERVICE_PAYABLE` (pass-through, not Yetari revenue).

### 18A.3 Health and appointments (non-urgent only)
- Prominent notice on every health screen: **not for emergencies** — emergency numbers configured per country are shown; no emergency triage in the app.
**Customer**: search partner hospitals, clinics, practices and professionals; filter by location, specialty, service and availability; choose a slot; book for self or **for another person** (name, phone, date of birth only if the establishment requires it); see announced fees (consultation fee as set by the establishment + YETARI fee if enabled); receive the establishment's confirmation; modify/cancel per displayed conditions.
**Partner**: establishments, services, professionals (with professional licence verification — GOVERNMENT rules, manual check, §16.5.1/§16.21); schedules and slots; confirm, refuse, reschedule, mark no-show; administrative information needed for the appointment.
**Statuses shown**: Demande envoyée · Confirmation en attente · Rendez-vous confirmé · Patient arrivé · Rendez-vous terminé · Annulé / Absent.
**Health data protection**
- Collect the **minimum**: optional short "motif" free text only if the establishment requires it, with a warning not to share sensitive details; no medical records, results or diagnoses stored by Yetari.
- Access limited to the patient (and the booker for third-party bookings, minimal info) and authorised staff of that establishment; Yetari support sees health details only with a specific permission, logged.
- Health booking data **never** feeds food recommendations, personalisation, advertising or AI Insights at individual level (aggregated counts only).
- Linked-ride drivers see only pickup and the establishment address — **no specialty, reason or appointment details**.
- Explicit consent for processing health-related data; retention per legal advice (§16.13).

### 18A.4 Technicians and home services
- Configurable categories (admin): plomberie, électricité, froid & climatisation, réparation d'appareils, informatique, mécanique, other approved services. Each category can be switched on/off.
**Customer**: describe the need with photos (and voice note); choose the intervention location (address rules §2); view technicians' skills, areas, availability, rates and reviews; request a **quote** (from one or several technicians); accept a quote and schedule; track status (Demandé · Devis reçu · Accepté · Programmé · En route · Sur place · Terminé · Confirmé par le client · Litige); confirm completion and review.
- **Quote lines always separated**: diagnostic fee · déplacement · main-d'œuvre · pièces et fournitures · frais YETARI (if enabled). Quote validity date; total shown.
- **Any extra (supplément) requires the customer's approval in the app before the work** (ChangeRequest, §2A rule 5); otherwise it cannot be charged.
- Payment: diagnostic fee and/or final amount via Yetari (mobile money/card, including mobile money on site after the job); cash to the technician only if enabled for technicians (§7.9, OFF by default; then technician's money → commission receivable like drivers, §17.7). Amounts for the technician go to `TECHNICIAN_PAYABLE`; paid out under §8.3 after completion confirmation and dispute window.
**Technician (YETARI Partner, technician space)**: profile, skills, certificates, service areas (map zones), availability, requests, quotes, interventions with navigation to the customer (§16.23), photos before/after, statements. Onboarding with eligibility rules, ID verification and skill checks (§16.5.1, §16.21); flags and ratings (§16.19, §16.4). Safety: SOS and visit check-in/out for both sides.

### 18A.5 Partner monthly subscription (OFF at launch)
- Applies to categories chosen in admin (hotels, hospitals/clinics, practices/professionals, technicians, other listed service providers).
- **Launch rule: OFF by default.** While OFF: no mandatory paid subscription, no charges, no subscription debt, no blocking for non-payment. Plans can be **prepared** in admin before activation.
- **Activation** by an authorised admin (Owner/Country manager, second approver, §16.38) at a chosen date, after an announced **transition period**. After that, the subscription may become required to stay actively listed and receive **new** bookings in the concerned categories.
- Before it applies: notify partners of amount, frequency and effective date; present the new terms for acceptance; collect the authorisations needed for the chosen payment method; let the partner pay or decline new paid-listing bookings.
- **A commercial obligation is not a direct-debit authorisation**: recurring charges only where the payment method really supports it **and** the partner authorised it; otherwise an invoice and manual renewal.
- **Billed entity**: independent professional, organisation, or establishment/branch — per the published plan. Never bill each employee account of the same establishment.
- `SubscriptionPlan` (country/city, categories, billed entity type, monthly amount + currency, effective date, transition period, cycle and renewal date, allowed payment methods, grace period after failure, suspension conditions) and `PartnerSubscription` with statuses: **FREE_AT_LAUNCH · TRANSITION · ACTIVE · PAYMENT_PENDING · OVERDUE · SUSPENDED_FOR_NEW_BOOKINGS · TERMINATED**; `Invoice` per period (sequential, immutable, §16.1).
- A suspended partner keeps access to **existing bookings, statements, payment regularisation and support**.

### 18A.6 Small customer booking fee (OFF at launch)
- A YETARI platform fee charged to the customer **only for an effectively confirmed** booking/appointment. **OFF by default**, switch independent from the partner subscription.
- `BookingFeePolicy` (Pricing center §16.38): on/off; categories and services; countries and cities; **fixed amount** and currency; effective date; payment and refund rules. No amount hard-coded.
- When ON: shown from the request summary; labelled "Frais de plateforme YETARI"; separate from room price, fees or service price; total and conditions accepted before confirmation; the receivable and collection are triggered **only after effective confirmation**, with the accepted method. If payment fails, show the real status — never as collected.
- **Never charged for**: a search, a profile view, a refused or expired request, an unconfirmed appointment, a quote proposal alone, a notification.
- **Charged once per eligible booking** (unique key per booking; multiple technical records of the same appointment never create multiple fees). Linked transport keeps its own fare and payment.

### 18A.7 Price changes, cancellations and refunds
- All plan and fee rules **versioned** with effective date, accepted rate, scope, author, reason and history (§16.38).
- Bookings confirmed under a free rule **stay free**; later activation never creates retroactive fees. A pending request keeps its accepted quote during validity; a new quote needs the customer's agreement before any paid confirmation. **A date change does not automatically create new fees.**
- Refund of the customer booking fee if the partner cancels or can't honour the booking; correction of duplicate charges and platform errors; cancellation and no-show rules displayed before acceptance; refund statuses confirmed by the real payment channel (§7.5).

### 18A.8 Apps, admin and ledger
- **Customer app**: Services & Réservations tab; requests and confirmations; service price, YETARI fee and transport shown separately; receipts and refund tracking.
- **YETARI Partner app and web**: tools per partner type (merchant, hotel, health, technician); availability and requests; subscription status, upcoming rates, invoices and payments; clear explanation of what happens if a subscription expires.
- **Driver app**: only linked trips explicitly confirmed by the customer; existing availability and eligibility rules.
- **Admin**: partners, bookings, disputes and access per category; the two fee types configured separately; **preview** of amounts, dates and affected partners/customers before activation; activations and price changes logged; tracking of subscriptions, collections, unpaid invoices and refunds.
- **Ledger accounts kept separate**: `PARTNER_SERVICE_PAYABLE` (service value: rooms, consultation fees, technician work), `SUBSCRIPTION_REVENUE`, `PARTNER_SUBSCRIPTION_RECEIVABLE`, `BOOKING_FEE_REVENUE`, commissions if any, transport (§17.7), payment provider fees, refunds. Integer amounts + currency; transactions, unique IDs and idempotency on every money-moving action.
- All interfaces and notifications in French and English.

### 18A.10 Partner onboarding framework (hotels, health, technicians)
- **Entry points**: self sign-up in YETARI Partner (app or web) by category, or **invitation** by a Yetari field agent / onboarding manager (assisted onboarding on the agent's phone, with the partner's own consent and sign-in).
- **Configurable checklists** per country × category (Rules center §16.39): required documents, verifications, contract versions, setup steps, minimum content quality. Each document has an expiry date when relevant; expiry triggers reminders and, for GOVERNMENT requirements, automatic suspension of new bookings (§16.5.1).
- **Common statuses**: APPLIED → DOCUMENTS_SUBMITTED → UNDER_REVIEW → (INFO_REQUESTED ↔ UNDER_REVIEW) → VERIFIED → CONTRACT_ACCEPTED → SETUP → TEST_BOOKING → LIVE; later SUSPENDED (reason, end date) → REACTIVATION_REVIEW → LIVE, or REJECTED / OFFBOARDED. Every decision with reason, reviewer and audit (§16.11).
- **Progress tracker** for the partner: what's missing, what's under review, estimated review time; messages with the reviewer in-app.
- **Reviewers**: ONBOARDING_MANAGER with a **category permission** (hotels / health / technicians); health files require the `healthOnboarding.REVIEW` permission and two-person approval for going LIVE. Review queue per category with SLA.
- **Identity**: owner/manager/professional ID with camera capture, liveness and face match or manual check (§16.21). **Payout account** verified, with change protection (§16.35).
- **Test booking** done with Yetari staff before LIVE (checks notifications, confirmation, cancellation, payment display).
- **Re-verification**: at each document expiry and at least yearly (config); serious complaints trigger a review (§16.2, §16.19 adapted).

### 18A.11 Hotel onboarding
1. Account: establishment name, owner/manager contact, number of properties.
2. **Legal documents**: business registration (e.g. RCCM) and tax ID (e.g. NIU), hotel operating licence / classification from the tourism authority where applicable (list confirmed by a lawyer), manager ID.
3. **Property verification**: address pin and landmark, real photos (rooms, entrance, reception) checked by moderation; optional video call or site visit by a field agent.
4. Contract and terms (commission/subscription status, cancellation rules responsibility, data protection), payout account.
5. **Setup**: room types, capacity, amenities, rates, nightly availability, policies (check-in/out, deposit, ID required, children, cancellation/no-show), confirmation mode (instant or request), staff accounts (manager, reception) with permissions.
6. Test booking → LIVE. Optional later: connection to the hotel's channel manager/PMS.

### 18A.12 Health onboarding (strictest category)
**Who**: hospitals, clinics, medical/dental practices, laboratories and imaging centres (appointment booking only), and independent professionals (doctors, dentists, specialists, nurses, midwives, physiotherapists, psychologists, etc. — list configurable).
**A. Establishment verification**
- Legal existence: business or association registration, tax ID where applicable.
- **Authorisation to operate** issued by the health ministry or competent authority (e.g. MINSANTE authorisation for private health facilities — exact documents confirmed by a Cameroonian health lawyer), with expiry date.
- Named **medical director / responsible professional** with their own professional verification (B).
- Address and photos of the premises; optional site visit or video call.
**B. Professional verification** (each listed professional)
- ID verification (§16.21) and **registration with the relevant professional order** (e.g. Ordre National des Médecins du Cameroun, order of dentists, of pharmacists, nurses/midwives bodies — per profession), registration number and certificate uploaded; verification against the order's public register when available, otherwise by contacting the order or with the establishment's sworn attestation; diploma/specialty proof for any specialty displayed.
- Status per professional: VERIFIED / PENDING / EXPIRED / REJECTED; only VERIFIED professionals can receive bookings. Expiry or striking-off → immediate removal from booking.
**C. Contract and data protection**
- Health partner terms + **data processing agreement**: Yetari processes only appointment data on the establishment's behalf; confidentiality; no medical records; breach notification duties (§16.41); retention rules.
- **Professional ethics compliance**: listings are **informational only** — no "best doctor" rankings, no sponsored/boosted health placements (sponsoredPlacements forced OFF for health), no promotional claims; wording reviewed before LIVE. Customer feedback limited to **service experience** (punctuality, reception, booking accuracy) — not medical quality — and moderated (config per country after legal advice).
- Each establishment states clearly whether it handles emergencies on site; the app itself is never an emergency channel.
**D. Setup**
- Services offered (consultation types), consultation fees as set by the establishment (displayed as theirs), professionals and their schedules, slot length, buffer, confirmation mode, cancellation and no-show rules, administrative information patients must bring (ID, insurance card, referral letter).
- **Staff accounts with least privilege**: establishment admin, receptionist (manages bookings, sees name/phone/time/motif if required), practitioner (sees own schedule). **Mandatory two-step verification** for all health staff; session timeout; access logs visible to the establishment admin.
- Short **privacy and platform training** for staff (completion recorded) before LIVE.
**E. Go-live and monitoring**
- Two-person approval (health reviewer + Country manager) → test booking → LIVE.
- Monthly check of no-show/cancellation by establishment, response times, patient complaints about the service; serious complaints (privacy breach, misconduct report) → immediate review, possible suspension of new bookings, and referral to the competent authority when legally required.
- Re-verification of authorisations and professional registrations at expiry and at least yearly.

### 18A.13 Technician onboarding
1. Individual or company account; ID verification and eligibility rules (§16.5.1: age, ID, education-or-age, waivers).
2. **Skills per category**: declared experience, certificates/diplomas (e.g. vocational qualifications), photos of past work, references; **practical test or interview** by a Yetari reviewer or partner workshop for categories configured as requiring it.
3. **Regulated work**: categories that legally require a licence or certification (e.g. some electrical, gas, refrigerant handling — confirmed by a lawyer) are GOVERNMENT rules, not waivable.
4. Background check where legally possible; insurance (civil liability) required or recommended per category (config).
5. Tools/equipment and means of transport declared; service zones on the map; working hours.
6. Rates: diagnostic fee, travel fee rules, hourly/flat labour indications (technician's own prices), within admin min/max guards.
7. Training: Yetari code of conduct, quote rules (separated lines, approval of extras), safety (SOS, check-in/out), photo documentation.
8. **Probation**: first N jobs with limits (job value cap, zones) and closer review of ratings; then full LIVE.

### 18A.9 Acceptance tests
- Both fee types are OFF after installation; enabling them is an authorised admin action (with second approval); a prepared but inactive configuration charges no one.
- A free booking already confirmed stays free after activation; no retroactive fees; a date change creates no new fee.
- Correct rates apply by country, city and category; the customer sees and accepts fees before commitment.
- A refused or expired request generates no fee; a repeated confirmation charges once; failed or repeated payments create no duplicates.
- No recurring charge without proper authorisation; suspended partners still manage existing bookings, statements, regularisation and support.
- Refunds and statements match real payment movements.
- No hotel double booking across overlapping stays (concurrency test); technician extras can't be charged without customer approval; quote lines are separated.
- Medical information is accessible only to authorised people; linked-ride drivers see no medical details; health data never reaches recommendations, advertising or individual AI analysis.
- Hotel, health and technician bookings never create rider deliveries; linked trips reach drivers only after customer confirmation.
- Onboarding: no partner reaches LIVE with missing required documents; health LIVE needs two approvers; only VERIFIED professionals receive bookings; an expired authorisation or professional registration removes bookings automatically; health staff cannot sign in without two-step verification; receptionists cannot see more than allowed; sponsored placements are impossible for health; technician probation limits apply; regulated technician categories can't be waived; test booking required before LIVE.
- The five products stay consistent across devices; fr/en complete.
