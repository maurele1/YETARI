# Yetari spec — Dispatch, authentication, permissions, security

## 9. Dispatch
- Offer only to riders who are approved, AVAILABLE, in the zone, with a location fresher than `maxLocationAgeSeconds` (config, e.g. 60s).
- **Pilot rule: one active delivery per rider**, enforced by a partial unique index on active assignments.
- `DispatchOffer`: offerId, orderId, riderId, createdAt, expiresAt, outcome (ACCEPTED | REJECTED | TIMEOUT | INVALIDATED), assignmentVersion.
- **Accept is atomic**: single conditional UPDATE (order assignmentStatus = OFFERED, matching assignmentVersion, offer not expired, rider has no active job) that increments `assignmentVersion`. Zero rows updated → offer rejected with a clear error. Expired offers can never be accepted; reassignment invalidates all earlier offers.
- Ranking among eligible riders: **quality-based dispatch** (§16.18) — closest comparable candidates, then best rating and fewest complaints. Flagged riders follow §16.19.
- Radius expansion: start radius → expand in steps up to a max (config) → manual dispatch queue with alert.
- Admin overrides go through the same constraints and require an audit reason.
- Rider location UI always shows **last GPS update time**; stale locations are shown as stale, never as live.

## 10. Authentication, permissions, security
### 10.1 Identity and roles
- `User` + `Membership(userId, role, scopeType: PLATFORM|COUNTRY|CITY|MERCHANT, scopeId)` — a user can hold several memberships.
- Roles: CUSTOMER, RIDER (delivery only), DRIVER (rides only), TECHNICIAN; partner-organisation roles scoped to their organisation/establishment/branch: MERCHANT_OWNER, MERCHANT_STAFF (with permissions §16.15), PHARMACIST, HOTEL_ADMIN, HOTEL_STAFF, HEALTH_ADMIN, HEALTH_RECEPTIONIST, PRACTITIONER (§18A.12); ORG_ADMIN, ORG_MEMBER (corporate, §18.3); Yetari staff positions and permissions per §16.25 (e.g. DISPATCHER, SUPPORT, FINANCE, ONBOARDING_MANAGER with category permissions such as healthOnboarding.REVIEW, PLATFORM_ADMIN/Owner).
- Admin staff positions, custom roles, scopes, money limits and access management: §16.25.
- **Server-enforced** on every API route and every WebSocket subscription: customers → own orders; merchant staff → authorised stores; riders → their assignments/offers; support and finance → separate permission sets; country/city scope from membership.

### 10.2 OTP login (see §16.20 for email, WhatsApp and PIN sign-in)
Hashed codes, expiry (e.g. 5 min), single use, resend cooldown, max verify attempts per code, request limits per phone and per IP. SMS provider behind an interface (mock in dev).

### 10.3 Delivery codes
Generated server-side with a CSPRNG, stored hashed, shown only to the customer/recipient (app or SMS). Limited attempts, expiry, single use. **Rider-facing APIs never return the code.**

### 10.4 Sensitive files
Prescriptions and ID documents in a private bucket: upload type/size validation, access only for authorised roles, short-lived signed download URLs, access logged, retention policy configurable (founder to define with legal advice).

### 10.5 Secrets
Never in git or mobile bundles. Environment variables / secret manager. `.env.example` contains placeholders only.
