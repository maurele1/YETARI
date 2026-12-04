# Yetari spec — Payment methods, payment summary, deposits, reconciliation, WhatsApp, cash change, pay by a relative, profit
Part of **§16. Core completeness (built in Phases 1–2)** — these are part of the core product, not optional growth features. Section numbers are global; see the index in CLAUDE.md.

### 16.17 More payment methods
All through the `PaymentProvider` interface and capabilities (§7.1, §7.6); a method is offered only if an enabled provider declares it.
- **Debit/credit cards (Visa, Mastercard)** — local and international cards via a card-capable aggregator/processor. Hosted payment page or provider SDK with 3-D Secure. **We never see or store card numbers**; saved cards are provider tokens only (last 4 digits + brand for display).
- **Bank account** — bank transfer with a unique reference (reconciled automatically from provider/bank statements or manually by FINANCE), and bank debit if a provider supports it. Mainly for corporate accounts (§18.3) and merchant/partner payouts.
- **Diaspora payments** (§18.2): international cards (Visa/Mastercard), plus **international payment partners** (e.g. international aggregators, wallets or money-transfer partners) added as providers when contracts exist. A diaspora user can **link family members** in Cameroon ("sponsor"): order or book rides for them and pay from abroad, with optional monthly spending limits; the family member sees "paid by [sponsor]".
- Payment method availability configured per country, service and order type (e.g. cash not allowed for diaspora orders).
- Card disputes/chargebacks from providers create DISPUTE cases (§16.2) and hold related payables.

### 16.31 Payment summary before confirmation
Before the customer confirms (app, web, WhatsApp, USSD), one screen shows:
- **Who is charging**: "Payé à Yetari (nom légal de la société) pour le compte de [Merchant / Chauffeur]" — the legal model (Yetari as collecting agent vs seller of record) to be confirmed by a lawyer/accountant, then shown consistently on the screen, the mobile-money prompt reference and the receipt.
- **What is being paid for**: items/service with options, delivery or ride, each fee (service, small-order, surcharge, scheduling, self-pickup), deposit, tip, discounts, taxes — itemised.
- **Beneficiaries**: merchant (goods), rider/driver (tip 100%), Yetari (fees/commission), deposit held by Yetari or the gas depot.
- **Full total** in XAF, payment method, and for cash: the exact amount to hand over. For mobile money/cards: the amount that will appear on the prompt, plus any provider fee the customer pays.
- Cancellation and refund conditions for this stage (§16.26), with a link to full terms.
The confirmation stores what was shown (quote snapshot, §16.7). The mobile-money request uses the same amount and a reference the customer can recognise.

### 16.32 Refundable deposits (e.g. gas cylinders)
- `Deposit` record: type (GAS_CYLINDER, later others such as crates/bottles), amount, currency, customer, merchant/depot holding it, status `HELD → REFUND_REQUESTED → REFUNDED | FORFEITED`.
- Collected deposits go to `CUSTOMER_DEPOSITS:{type}` (a liability, never revenue or merchant earnings until forfeited per rules).
- Refund when the empty cylinder is returned and checked (rider or depot confirms condition, photo); refund to the original method or customer credit; partial refund for damage per config.
- "Exchange" orders (empty given at delivery) charge no deposit; the rider confirms the empty was received, otherwise a deposit is charged per pre-agreed rule shown at checkout.
- Deposit balances per customer are visible in the app; forfeiture after a configured period only with notice.

### 16.33 Daily reconciliation
An automated **daily close** per country/currency (BullMQ job + FINANCE screen):
1. Import provider statements/settlement reports (aggregator, card processor, international partners, Aurelius Pay) via API or file upload.
2. Import bank account movements (statement file/API) for transfers, settlements and payouts.
3. Match against internal records: payment attempts, refunds, payouts, settlements, fees, ledger entries.
4. Rider/driver cash: collected vs remitted vs outstanding; commission owed by drivers; overdue amounts.
5. Ledger integrity: every journal balances; provider clearing accounts tend to zero after settlement.
- Each mismatch (missing on one side, amount/currency difference, duplicate, unknown reference) opens a RECONCILIATION case with the evidence.
- Daily report: totals per provider and method, matched %, open differences and their age; alerts when differences exceed thresholds.
- A day is **closed** by FINANCE after review; closed periods can only be corrected with new adjustment entries dated in an open period.

### 16.34 WhatsApp ordering rules
- Uses the **same backend services** for quotes, orders, payments and state changes as the apps (§11.2); WhatsApp is only another channel.
- Official WhatsApp Business Platform; webhook signature verified; **incoming messages deduplicated by message ID**; out-of-order messages handled.
- **Consent**: opt-in recorded (when, how, which number) before any business-initiated message; opt-out ("STOP") honoured immediately.
- **Templates**: business-initiated messages (order updates outside the window, reminders) use **approved templates** in fr/en; template IDs stored in config.
- **Messaging window**: free-form service replies only inside the customer service window Meta currently documents (24 hours after the customer's last message); outside it, only approved templates. The integration checks the window before sending.
- The customer explicitly confirms items, address and total (§16.31) before an order is created.
- **Human escalation** always available ("parler à un agent"), routed to support cases (§16.2) with the conversation attached; AI agent rules from §18.10 apply.
- Rules are re-checked against Meta's current documentation before launch and documented in `docs/features/whatsapp.md`.

### 16.36 Revenue, costs and true profit (after all costs)
Goal: know the **real profit** of Yetari — per order/ride, service, city/zone, merchant and month — after removing **all** costs, actual where known and **estimated** where not.

**Profit layers (always shown in this order)**
1. **Gross order value** (what customers paid, incl. goods passed through to merchants) — for volume only, not revenue.
2. **Net revenue** = commissions + delivery/service/scheduling/pickup fees + ride commissions + surcharges + Pass/subscription + featured placement + other platform income − promotions funded by Yetari − customer credits − refunds borne by Yetari.
3. **Contribution margin** = net revenue − **variable costs**: rider/driver pay and bonuses, cancellation compensations, payment processing and payout fees, chargebacks, bad debt and uncollectable cash/commission debt, fraud losses, SMS/WhatsApp/email per message, maps/routing calls, KYC checks, AI usage, insurance per trip if charged per use, deposits forfeited or lost (net), packaging/bags given away.
4. **Operating profit (EBITDA)** = contribution margin − **fixed and semi-fixed costs** allocated: salaries and contractors (support, ops, onboarding, finance, safety, tech, management), office/hub rent and utilities, cloud and software subscriptions, developer tools, marketing and acquisition campaigns, rider/driver recruitment and training, equipment (bags, helmets, phones) not recovered, insurance policies, licences and permits, legal and accounting fees, bank fees, travel, other overheads.
5. **Net profit** = operating profit − depreciation/amortisation (equipment, capitalised development if the accountant chooses) − interest − **corporate income tax** and other business taxes (estimated by configured rates until the accountant's figures are entered).

**Where costs come from**
- **Automatic (actual)** from the ledger and providers: partner pay, processing fees, refunds, promotions, chargebacks, payout fees; message/maps/KYC/AI/cloud usage from provider invoices or usage APIs (§16.35 cost monitoring).
- **Costs module in admin (FINANCE)**: enter or import (CSV/accounting export) monthly expenses with category, amount, currency, period, city/service if specific; recurring costs (salaries, rent, subscriptions) set once and repeated monthly; attach invoices.
- **Estimates** where actuals are missing: cost rules per category (e.g. "SMS ≈ X FCFA per order", "support ≈ Y FCFA per complaint", "insurance ≈ Z per month") managed in the Pricing/Rules governance (§16.38–16.39). Every figure is labelled **Réel / Actual** or **Estimé / Estimated**, with the share of estimated costs shown; estimates are replaced by actuals when they arrive and the history is kept.

**Allocation of shared costs** (configurable rules, documented on screen)
- Direct when a cost belongs to a city/service (e.g. Douala hub rent → Douala).
- Otherwise allocated by a chosen driver: number of orders/rides, net revenue, delivery minutes, support cases, or staff time split entered by managers.
- Results available per **order/ride (unit economics)**, service, city, zone, merchant, merchant type, customer cohort and month.

**Reports and indicators**
- Profit & loss by month, city and service, with the five layers; actual vs estimated; trend and variance vs previous period and vs budget.
- **Unit economics**: average net revenue, variable cost, contribution and fully-loaded profit **per order and per ride**; by service and city.
- **Break-even**: orders/rides per day needed per city and service to cover fixed costs; current gap.
- **Cash view**: cash runway (months of operation left at current burn), cash tied up with riders, receivables (commission owed by drivers/merchants), deposits held.
- Loss-making areas highlighted: services, zones, merchants, hours, promotions or customer groups that lose money after all costs.
- Budgets per month/city/category entered in admin; alerts when costs exceed budget.
- Export to CSV/Excel for the accountant; this is **management reporting**, the official statutory accounts remain with the accountant.
- Feeds the expansion gate (§15) and AI Insights (§18.10.1).

### 16.45 Cash change ("la monnaie")
- At checkout for cash orders, the customer states the note they will pay with ("Je paie avec un billet de 10 000") so the rider knows the change needed; a reminder to prepare the exact amount.
- Riders can hold a **change float** recorded in `RIDER_CHANGE_FLOAT:{riderId}` (separate from collected cash and earnings), issued and reconciled by FINANCE.
- If change isn't available: return the difference by mobile money from the platform within minutes (preferred), or credit it as **refundable** customer balance (customer's choice), never forced.
- Rounding only through the configured cash rounding rule (§4), shown before confirmation.

### 16.53 Pay by a relative — shared invoice links ("Faire payer par un proche")
Any **payable invoice** in Yetari can be shared so another person, in Cameroon or abroad, pays it. Flag `payByRelative` (+ per channel and per invoice type, §16.52). The **payer can differ from the customer and from the service beneficiary.**

**Terminology**: `Invoice` here = the **payable bill** (what is owed now) with `InvoiceVersion`s; tax documents (receipts, fiscal invoices, credit notes, §16.1) are generated from it after payment. Applies to: meals, groceries, shop and pharmacy orders; parcels and deliveries; rides; gas and errands; hotel bookings; medical appointments; technician jobs; partner subscription invoices; platform fees **actually enabled and due**; other authorised types. Each service's own payment and eligibility rules still apply (e.g. cash-only flows, pharmacy rules).

**1. In the payment step**
- After the usual methods: **« Faire payer par un proche »** — *« Partagez cette facture avec une personne au Cameroun ou à l'étranger. »*
- Actions: Share invoice · Copy link · Share via WhatsApp/SMS/e-mail through the phone's share sheet. Prepared message: YETARI name, invoice reference, an **authorised** service description, amount and currency, secure link. The customer picks the recipient and confirms the share themselves.
- Then show **« En attente du paiement de votre proche »**. Sharing or opening the link **never** means paid.
- Customer app distinguishes **Lien partagé · Paiement en cours · Payé**, and lets the customer view status and manage (revoke/regenerate) their links.

**2. Web payment page** (no app install, no mandatory account unless the payment method requires it, fr/en, light page for weak connections, §12.1)
- Shows: invoice reference and date; status and **due date/time**; service or products; beneficiary (only as authorised for sharing); merchant/establishment/professional; **collecting entity** and the commercial recipient of the funds (§16.31); items, quantities, fees, discounts, taxes; total and currency; relevant cancellation/refund conditions.
- Businesses/establishments: registered name and validated commercial identity. Independent professionals: name + service category ("Plombier Samuel", "Chauffeur Tobi"). **Verification badges only for checks really performed** (§16.21, §18A.10).
- **Amount and payee come from the backend**; nothing in the link can change them.

**3. Parties kept separate**: debtor (person/organisation owing), service beneficiary, sharer, **effective payer**, payee (merchant/establishment/professional). A paying relative: does not become account owner; gets no right to modify/cancel the booking, change beneficiary, items or settlement account; no access to the customer's other invoices. Collect only the payer data needed for payment and receipt (name optional, contact for receipt); **international phone numbers and e-mails accepted** (no forced +237).

**4. Local and international methods**
- Show only methods **really available for this invoice and this payer**: MTN MoMo, Orange Money, international card (if provider and Yetari contract allow), Aurelius Pay (when operational), other validated channels.
- Capability matrix configured per provider × payer country × currency × invoice type × amount limits × method × collection/settlement/refund capabilities (§7.6). **Test real acceptance from each target country before advertising it.**
- Cards via the provider's secure hosted flow (3-D Secure); Yetari never stores full card numbers, CVV or mobile-money PINs.
- **Currency conversion**: distinguish invoice currency (XAF) from debit currency; show amount, rate, fees and validity **only when actually known**; label estimates clearly; never present a EUR/USD estimate as a guaranteed debit. The payer sees and accepts the applicable amount before validating.

**5. Secure link**
- Random, hard-to-guess token (≥ 128 bits), bound to one invoice **and version**; expiry; revocation by an authorised person; regeneration after the invoice is revalidated; payment disabled once paid; rate limiting and lockout on repeated access attempts.
- **No personal or sensitive data in the URL.** The link grants access only to that invoice and its payment.
- **Message previews and page views never consume the link or trigger payment**: viewing is read-only (GET); payment starts only after an explicit payer action (POST with confirmation).
- Pages marked `noindex`; token stripped/redacted from logs, analytics, ad tools and third-party scripts (no third-party trackers on payment pages; strict referrer policy).

**6. Invoice privacy**
- The customer previews exactly what will be shared and can reduce optional details.
- **Health**: understandable billing label (e.g. "Consultation — Clinique X"), **no diagnosis, prescription, results or medical documents**, patient identity limited to what is authorised and necessary.
- Never exposed: full personal address, live location, ID documents, full bank details, account history. The receipt sent to the customer doesn't reveal the payer's sensitive payment data (masked method only).

**7. Confirmation and no duplicates**
- Backend creates the `PaymentAttempt` with invoice reference, version, expected amount, currency, provider reference and idempotency key; confirmation only after server verification (authentic notification, real transaction status, amount and currency, invoice and payment references, merchant account — §7.3). A screenshot, click or "success" return page is never enough.
- **V1: the link pays the full outstanding balance**; partial payments need a dedicated future flow.
- Concurrent attempts: show "un paiement est déjà en cours"; avoid needless parallel attempts; check an uncertain attempt before allowing a new one; each external transaction recorded once; late or excess payments → reconciliation and refund (§7.4, §16.33).
- After confirmed payment: invoice updated → all its share links disabled → customer and payer notified → receipts produced → only the now-authorised service steps are triggered (e.g. order placed, booking confirmed per its own rules).

**8. Holds, changes, cash**
- Sharing never extends a stock reservation, room, slot, transport offer or quote validity. The page shows the deadline and what happens if payment is late (e.g. "la réservation sera libérée à 18 h 40").
- If the invoice, price or service changes: revalidate availability → new `InvoiceVersion` → customer accepts the new amount → old-version links can no longer be paid.
- Paid in **cash or by another channel**: balance updated, link payment disabled, apps synced.
- **Riders and drivers see the real remaining amount to collect** from the server before collecting cash; after a relative pays, the collection instruction updates to 0 and cash collection is blocked. If the partner app is offline, the amount is marked **« statut peut-être ancien »** and the app asks to refresh or call support before taking cash.

**9. Refunds and subscriptions**
- Each refund is tied to the **payment actually received** and goes back to **the effective payer's original method** (per provider capability and conditions) — never automatically to the beneficiary. Refund stages tracked separately (§7.5).
- A relative paying a **partner subscription invoice** settles only that invoice/period, gives no account ownership, and authorises **no future charges** on their method.
- This feature never activates fees currently configured OFF (§18A.5–18A.6).

**10. Products**
- **YETARI Partner app/portal**: share authorised invoices (e.g. subscription invoices, technician quotes once accepted); see debtor vs beneficiary vs payer; receive confirmations and statements.
- **Rider/Driver**: real remaining amount, updated instructions, no second cash collection.
- **Admin**: search an invoice and its links; view attempts, payments, refunds, anomalies; revoke links (permission); configure channels, countries, currencies, limits and link validity (Rules/Pricing centers); track **collection** separately from **settlement** of funds.

**11. Backend**: `Invoice`, `InvoiceVersion`, `InvoiceShareLink`, `Payer` and party relations, `PaymentAttempt`, `Payment`, `Refund`, ledger entries, notifications, audit. Report which international payment integrations are operational, simulated or still to validate.
