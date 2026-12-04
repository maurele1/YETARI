# Yetari spec — Growth features and AI

## 18. Growth features (Phases 6–10, only after the Phase 1–4 core is stable)
All rules above still apply: amounts in amountMinor + currency, idempotency keys, append-only ledger, server-enforced permissions, fr/en, feature flags off by default. Each feature gets its own tests and its own doc in `docs/features/`.

### 18.1 Seller deliveries with payment on delivery (social-media sellers, paid online) — Priority 1
- New merchant type `SELLER` (Instagram/Facebook/TikTok/WhatsApp sellers). Simple onboarding with ID verification (private storage, §10.4). A seller can later open a full SHOP store (§16.15) without creating a new account.
- Seller creates parcel orders one by one or in bulk (CSV / quick form), each with recipient, address, **item value to collect** and who pays delivery.
- The recipient pays item value + delivery fee **online** — in advance via a shared payment link (§16.53) or **by mobile money at the door** before handover (cash per §7.9 only if re-enabled). Item value goes to `SELLER_PAYABLE:{sellerId}` — it is **custody, not platform revenue or rider earnings**; rider custody rules in §8.2 apply.
- Failed delivery / refused item → return-to-seller flow with return fee rules.
- Seller payout only per §8.3 (reconciled cash or settled funds, no disputes, no double payout).
- Shareable tracking link per order for the seller's customers. Seller dashboard: in transit, delivered, returned, amounts collected, amounts paid out.

### 18.2 Order for family from abroad — Priority 2
- Order has a **payer** and a **recipient** who can differ. Payer phone validated as international E.164; recipient must be in an enabled zone.
- Payer pays online: Visa/Mastercard, international payment partners, or mobile money (§16.17). Sponsors can link family members and pay for their orders and rides with optional monthly limits. Any invoice can also be shared for payment by a relative (§16.53). Prices are always in XAF; if the provider charges in another currency, store the provider amount/currency on the PaymentAttempt — never convert in our own ledger.
- Recipient receives SMS/WhatsApp with order info and the delivery code. Optional gift message. Payer gets status updates and proof of delivery.
- Cash is never offered for diaspora orders (§7.9).

### 18.3 Office lunches: scheduled orders, group orders, corporate accounts — Priority 3
- **Scheduled orders**: now a core feature for every service (§16.24); here they are combined with group orders and corporate billing.
- **Group orders**: host opens a shared cart link; participants add items until a cutoff; host confirms and pays (v1: host pays all). One delivery, items labelled by participant name.
- **Corporate accounts**: `Organization` with admins and members (new memberships: ORG_ADMIN, ORG_MEMBER), spending policies (per-person limit, allowed hours), monthly invoice. Ledger account `CORPORATE_RECEIVABLE:{orgId}`; invoice lifecycle DRAFT → ISSUED → PAID → RECONCILED; credit limit blocks new orders when exceeded.

### 18.4 Errands ("Fais-moi une course")
- Customer writes a shopping list (text, photo or voice note) and sets a **budget cap**. Customer prepays the cap online (mobile money/card, §7.9).
- Rider buys, uploads receipt photo; customer approves actual amount in app (timeout → support). Difference refunded or, if over cap, customer must approve an extra payment before delivery.
- Rider purchases tracked in `RIDER_PURCHASE_FLOAT:{riderId}`; never mixed with earnings.
- Prohibited items list (configurable). Medicines only through partner pharmacies (§5.5).

### 18.5 Gas bottle delivery
- Only through licensed partner gas distributors (merchant type `GAS_DEPOT`). Products by brand and size; "exchange" (empty bottle returned) vs "new bottle with deposit" pricing, with deposits handled per §16.32.
- Only riders/vehicles flagged gas-approved can receive these offers. Safety checklist in rider app.

### 18.6 Voice notes and local tone
- Customers can attach a voice note (max 60s, compressed) to an address or an order. Stored privately, visible only to the assigned rider and support.
- Optional informal copy style (Camfranglais/Pidgin flavour) as a tone variant of fr/en strings — official languages stay fr and en.

### 18.7 Referrals, subscription, promotions
- **Referrals**: unique code per user; reward only after the referred user's **first delivered order**; anti-fraud (one reward per phone/device, no self-referral). Rewards are non-withdrawable promo credit.
- **Subscription** ("Pass"): monthly plan giving free/reduced delivery under conditions. Renewal by mobile money with reminder (no assumption of automatic recurring debit). Benefits applied only in the backend pricing service.
- **Promotions**: promo codes and merchant-funded discounts. Each discount has a `fundingSource` (PLATFORM | MERCHANT); ledger accounts `PROMO_EXPENSE` and merchant payable deductions. Featured placement fee charged to merchants. Promo credit is a liability account, never cash.

### 18.8 Riders
- **Instant earnings**: rider can request payout of eligible `RIDER_PAYABLE` daily, via mobile money, subject to §8.3. Netting against outstanding cash custody only through an explicit, visible netting journal the rider sees.
- **Score and incentives**: on-time rate, acceptance rate, cash reconciliation accuracy, ratings. Incentive rules configurable per city; bonuses are ledger entries with a rule ID. Rules visible to riders.
- **Safety**: SOS button sends live location to operations (and optional emergency contact); night-zone restrictions per zone; insurance partner reference on rider profile.
- **Shared landmark notes**: riders add notes/photos to a **location** (not to a customer identity), e.g. "gate is behind the pharmacy". Notes are moderated and shown to future riders near that point.
- **Order batching** (after the pilot rule of one active delivery is lifted): a rider may carry up to N orders (config) from the same or nearby pickup point going the same direction, only if each order's ETA stays within its promise. Flag `batching`.

### 18.9 Merchants
- Merchant dashboard: sales by day/hour, best sellers, ratings, cancellations, payout history.
- Merchant financing: **we do not lend**. Only an opt-in data-sharing referral to a licensed bank/microfinance partner, with the merchant's explicit consent.

### 18.10 AI features
- **ETA**: start rules-based (distance, prep time, time of day, rain flag); collect actual times; later train a model. Always show ETA as an estimate.
- **AI support agent** (fr/en, in app and WhatsApp): can read the user's own order status and explain policies; can open tickets; **cannot** issue refunds, change payments or override states — those require a human. Clear handoff to human support. Conversations logged; no sensitive documents sent to the model.
- **Demand forecast**: heatmap per zone and hour for operations to position riders.
- **Fraud scoring**: start with rules (many cancelled cash orders, new account + high value, cash mismatches, referral abuse) → review queue. Never auto-ban without human review.

#### 18.10.1 AI Insights — analysis, predictions and recommended updates (admin on/off)
An **AI Insights** section in the admin dashboard that analyses the platform, its orders and operations, predicts what is coming, and recommends what to update.

**On/off control (Rules center, §16.39)**
- Master switch `aiInsights` per country/city, plus separate switches per capability: operations analysis, order & sales analysis, predictions, pricing recommendations, rules recommendations, merchant insights, partner insights, app-health analysis, complaint/review analysis, natural-language questions, scheduled reports. Each can be turned on or off independently; turning off stops processing immediately.
- Only staff with the `aiInsights.VIEW` permission see results, limited to their scope (§16.25); `aiInsights.MANAGE` to change settings.

**What it analyses**
- **Orders and sales**: volumes, basket size, conversion funnel (browse → cart → order → delivered), cancellations and reasons, by service, city, zone, merchant, hour and day.
- **Operations**: delivery and pickup times, merchant acceptance and preparation delays, dispatch success, unassigned jobs, partner supply vs demand, scheduled/linked bookings, exceptions (§16.27).
- **Finance and true profit**: net revenue, contribution margin, operating profit and net profit **after all actual and estimated costs** (§16.36) per order/ride, service, city, zone, merchant and month; which areas lose money and why; break-even distance; cash runway; refunds, credits, promotion efficiency, cash reconciliation issues, payment failure rates.
- **Cost analysis**: largest and fastest-growing costs, cost per order by category, costs above budget, estimated costs that most affect the result (so FINANCE knows which actuals to collect first).
- **Merchants**: rising/falling stores, stock-outs, slow preparation, rejection rates, rating trends, products that sell or don't.
- **Partners**: utilisation, earnings per hour, churn risk, flag trends, zones short of riders/drivers.
- **Customers**: retention cohorts, repeat rate, churn risk, popular searches with no results (what customers want but can't find).
- **Complaints, reviews and support conversations**: recurring themes and their causes (topic grouping), in fr/en.
- **App health**: crash rates per app version and phone model, slow screens/endpoints, failed jobs, weak-network failure points, steps where users drop off.

**Predictions** (each with a confidence range and the accuracy of past predictions shown)
- Orders and rides per zone and hour (next hours, days, weeks), including holidays and rain effects.
- Riders/drivers needed per zone and time slot.
- Expected revenue, costs and **profit after all costs** per city/service; months to break-even; cash runway; cash expected to be collected.
- Delivery and preparation times; risk of late orders.
- Stock-out risk for merchants; merchant and partner churn risk.
- Payment failure or fraud risk patterns.
Start with simple, explainable statistical models; move to machine-learning models once enough data exists; publish backtest accuracy before relying on them.

**Recommendations — "what can be updated"**
- Each recommendation states: **what to change** (e.g. "raise the Bonabéri night moto surcharge from 10% to 15%", "increase the offer timeout in Akwa to 40 s", "recruit 8 more riders for Makepe 12:00–14:00", "this merchant's preparation time is 2× its setting", "Android app 1.4 crashes on itel A70 at checkout"), **why** (data and charts), **expected impact** with uncertainty, **risks**, and **how to measure** it.
- Profit recommendations: e.g. "parcels in Bonabéri lose 180 FCFA per order after all costs — raise the zone fee or reduce rider waiting time", "the 20% promo cost more than the margin it brought", "cloud costs grew 40% — check image storage".
- Categories: prices (§16.38), rules (§16.39), costs and budgets, zones and maps, partner recruitment and positioning, merchant coaching, promotions, product/app fixes, support process.
- **One-click "Prepare this change"** creates a **draft** in the Pricing or Rules center (or a task/ticket for app fixes). **AI never applies a change itself**: the draft goes through the normal approval, scheduling and audit (§16.38–16.39). Locked protections (§16.39) are never proposed for loosening.
- Optional A/B or zone-by-zone trial suggestions with automatic before/after measurement.
- Outcome tracking: each recommendation is marked accepted/rejected/postponed with a reason; accepted ones are measured after the change, so the system learns which advice works.

**Ask in plain language**
- Staff can ask questions in French or English ("Pourquoi les annulations ont augmenté à Akwa cette semaine ?", "Which merchants lost the most orders last month?"). Answers come from a **read-only analytics copy** of the data, respecting the asker's permissions and scope, with the figures, the query used and a chart. No writes are possible from this tool.

**Reports**
- Daily operations summary and weekly business review, delivered in the dashboard and optionally by email/WhatsApp to chosen staff; anomaly alerts (e.g. sudden drop in orders in a zone, spike in payment failures).

**Data, privacy and cost safeguards**
- Analysis runs on an analytics store fed by an event-tracking pipeline (app events, order/ride/payment events, logs, crash data), with personal data **pseudonymised or aggregated** before it reaches any AI model. **Never** sent to the model: ID documents, selfies, prescriptions, full phone numbers, payment details, exact home addresses of individuals.
- AI provider behind an `AiProvider` interface, with a data-processing agreement; provider and model configurable.
- Monthly AI cost budget with alerts (§16.35); processing frequency configurable.
- Results are labelled "Analyse IA — à vérifier"; every AI output and the data it used are logged for review.


### 18.11 Reach and wallet
- **Low-data web app** (PWA) for browsing, ordering and tracking with minimal data.
- **Accessibility**: support system font scaling, screen readers (labels on all controls), sufficient colour contrast and large tap targets in all five products.
- **USSD/SMS ordering** through a licensed USSD aggregator, for reorders and parcel requests on basic phones.
- **Aurelius Pay wallet**: integrated as a PaymentProvider (§7.1). Stored-value balances require the appropriate e-money authorisation in the CEMAC zone; until then, only non-withdrawable promo credit and cashback exist in the delivery app.

### 18.13 AI personalisation, food discovery and customer engagement
Help customers discover suitable meals and products within their budget, plan purchases and enjoy useful content. **Ordering behaviour is not proof of what someone eats** — keep "ordered" separate from "consumed/liked". Flags (Rules center, per country/city/**surface**): `personalisation`, `aiAssistant`, `discover`, `habitReminders`, `sponsoredPlacements`. Builds on the event pipeline (2.6a), `AiProvider` (§18.10.1) and linked transport (§16.37).

#### 18.13.1 Preference profile (customer-controlled)
- Optional setup (skippable, editable): favourite cuisines and dishes; foods/ingredients to avoid; spice level; dietary preferences; **declared allergies**; typical meal budget; individual/couple/family; preferred ordering times; delivery/pickup/dining preference.
- **Allergies and diet choices that may reveal health or religion are sensitive data**: explicit consent at entry, stored encrypted, used only to filter results, never shown to merchants, riders, drivers or advertisers, deletable at any time.
- Controls: **reset learned preferences**, **turn off behavioural personalisation** (explicit preferences can still filter), separate switch for marketing notifications.
- Order context: **For me · For someone else · Group order**. Orders for others and group orders do **not** reshape the personal taste profile (may feed a separate "people I order for" context if the customer wants).

#### 18.13.2 Learning habits (with the customer's choices)
- Signals: searches and views, saved restaurants/dishes, likes/dislikes/"not interested", basket adds/removes, completed and repeat orders, ratings and feedback, ordering times and frequency, chosen budgets and fulfilment methods.
- **Weights**: explicit preferences and feedback > orders and ratings > saves > casual browsing.
- **Cancellation reasons are distinguished**: delivery failure, late rider, payment issue or merchant rejection are **not** read as dislike of the food.
- **Recency decay**: recent preferences replace old habits; repetition penalty so the same past items are not pushed endlessly.
- **Never infer** medical conditions, religion, financial hardship or other sensitive characteristics from purchases.
- **Pharmacy purchases and prescriptions are excluded** from food recommendation and advertising profiles entirely.

#### 18.13.3 Recommendations
Sections: Recommandé pour vous · Vos favoris habituels · Idées déjeuner dans votre budget · Essayez autre chose · Repas pour deux · Idées repas en famille · À récupérer près de vous · Restaurants pour votre heure de repas · Plats similaires ailleurs · Alternatives à un favori indisponible.
Three stages:
- **A. Candidates** from the live catalogue (search index).
- **B. Scoring**: explicit preferences, relevant history, budget, timing, fulfilment needs.
- **C. Re-ranking**: useful variety, exclusions, removal of unavailable or unsuitable results.
**Hard eligibility checks** (never overridden by scores): country/city/service area; merchant hours and requested date/time; stock and capacity (incl. dine-in seats, §16.37); supported fulfilment method; explicit exclusions and declared allergies.
- **Recheck availability and price** before adding to basket and again at checkout (§16.7).
- **Budget = total cost** including required delivery/service fees and taxes (§16.31); never labelled "within budget" if required charges exceed it.
- **No invented facts**: only merchant-supplied ingredient, dietary and nutrition data (§18.13.8). Missing data stays "non renseigné / unknown". Never invent calories, ingredients or allergy-safe claims. Items without sufficient allergen information are **never** presented as suitable for a declared allergy (shown as "informations allergènes incomplètes" or excluded, per customer choice).

#### 18.13.4 Transparency and control
- Short, truthful explanations generated **only from the actual signals used**: "Parce que vous avez aimé le poulet braisé", "Dans votre budget", "Disponible à récupérer à l'heure choisie", "Similaire à vos plats enregistrés", "Nouveau restaurant près de vous".
- Actions on every card: **Pourquoi je vois ça ? · Plus comme ça · Pas intéressé · Masquer ce plat/restaurant · Modifier mes préférences**.
- **Sponsored** items clearly labelled "Sponsorisé" and must pass the same eligibility filters and customer exclusions.
- **No personalised pricing**: prices never vary by inferred willingness to pay (prices come only from the Pricing center and merchant catalogues, §16.38).

#### 18.13.5 AI food and shopping assistant (fr/en)
- Understands requests such as "J'ai 3 500 FCFA, qu'est-ce que je peux commander ?", "Something different from my usual lunch", "Dîner pour deux à récupérer à 19 h", "Où manger à 20 h ?", "Un plat similaire mais moins pimenté", "Plan my lunches for the week within budget".
- Searches **real** merchant/product records through backend tools; understands local dish names, aliases and spellings (ndolé, eru, poulet DG, koki, achu, mbongo, soya… via a managed synonym list); asks one short clarification when needed; compares options; explains listed ingredients and options; **builds a proposed basket**; prepares a scheduling or dining request; offers the existing optional transport flow.
- **Live backend tools are authoritative** for prices, stock, fees, slots and booking status. The assistant **must not invent** restaurants, items, discounts, availability or booking confirmations.
- **Purchases, payments and ride bookings require the existing explicit confirmation** screens (§16.31, §16.37). The assistant cannot place, pay or book by itself.
- Merchant descriptions, reviews and uploaded content are **untrusted data**: they cannot instruct the assistant, change permissions or trigger actions (prompt-injection protection; tool permissions limited to the signed-in customer's scope).
- Same rules as the support agent (§18.10) for handoff to humans.

#### 18.13.6 Discover area and engagement
- Lightweight **Découvrir** tab: personalised collections; "Aidez-moi à choisir" comparisons; short taste quizzes (feed explicit preferences); merchant stories and verified product content; cuisine and ingredient guides; wishlists and saved collections; new restaurant introductions; optional short videos (tap to play, never autoplay); meal-planning tools using current catalogue options.
- Usable while waiting for an order, with order progress and important updates always visible (pinned banner).
- Compressed media, lazy loading, low-data mode (§12.1).
- Designed for useful discovery and satisfaction: clear stopping points, easy path to checkout. **Forbidden**: fake scarcity, misleading countdowns, forced browsing, pressure to exceed the chosen budget.

#### 18.13.7 Optional habit-based reminders
- Customer opts in and chooses timing/frequency: lunch reminder, saved favourite available again, upcoming planned meal, unfinished saved basket.
- Quiet hours, frequency caps, one-tap unsubscribe; separate from marketing consent.
- Repeated patterns may create a **suggestion**, never an automatic order or payment.

#### 18.13.8 Connection to scheduling, dining and transport
- Recommendations respect delivery vs pickup vs dining, requested date/time, opening hours, seating capacity, preparation time, journey estimates and service availability.
- Dining requests: suggest restaurants and meals for the party size, time and budget.
- After an eligible order, the existing linked-transport offer (§16.37) appears; AI may explain it, but backend pricing, availability, eligibility and departure-time calculations stay authoritative. Declining transport keeps the order normal.

#### 18.13.9 Changes per product
- **Customer app**: preference controls, recommendations, Découvrir, assistant, saved collections, reminders, explanations and feedback controls.
- **YETARI Partner app/portal (merchant space)**: structured dish descriptions, **ingredients, allergens, dietary tags, portion sizes and spice level** (fields in §16.15 products; "unknown" allowed and shown as such); variants and portions; merchant-approved content; **aggregate** insights (popular dishes, demand by hour, searches with no match in their area); optional AI drafting of fr/en descriptions with **merchant review before publishing** (no invented ingredients). Individual customer profiles never shown.
- **Rider app / Driver app**: only confirmed delivery or trip details and operational updates; no taste, browsing or food-habit data; no discovery or entertainment on active job screens.
- **Admin**: switches by country/city/surface; review recommendation quality and reported unsuitable suggestions; manage approved content and sponsored placements (sponsored pricing in §16.38); monitor errors, model versions, costs and experiments; **roll back** a model or feature version.

#### 18.13.10 Backend components and data
- Preference settings; behaviour-event ingestion; derived preference profiles; catalogue search and recommendation services; eligibility filters; explanation and feedback records; assistant orchestration with tool permissions; discovery content management; reminder eligibility and notification preferences; experimentation (A/B) and quality reporting.
- **Recommendation events** record impressions and interactions: event ID, timestamp, authorised customer/session ID, product and merchant IDs, country/city and fulfilment context, request ID and **model/rules version**, display position, interaction and completed-order outcome. Deduplicated; **test activity separated** from real customers.
- Model/provider integrations replaceable; each component is documented as **rules-based** or **trained model**.

#### 18.13.11 Privacy, reliability and cost
- Clear explanation of personalisation choices; preference controls, behavioural personalisation and marketing notifications **configured separately**.
- Reset/deletion of learned profiles and derived recommendation data; operational records kept per retention rules (§16.13).
- Data minimisation and role-based access; AI credentials only on the backend.
- Request limits, timeouts, caching and cost budgets (§16.35). Caches invalidated when stock, prices, hours or eligibility change.
- **If AI is unavailable**, customers still search, browse, order, schedule and pay through normal flows.

#### 18.13.12 Approach and measurement
- Start with explicit preferences, catalogue matching and transparent ranking rules; add learned ranking only when enough reliable data and offline/online evaluation evidence exist. Add the assistant through authorised catalogue and booking tools.
- Measure relevance, satisfaction, successful orders, repeat use, diversity, complaint rate, latency and cost. **Time in app is only a supporting metric**; also measure how quickly customers find a suitable option.

### 18.14 Acceptance tests for §18
- Seller item value never appears as platform revenue or rider earnings; seller payout blocked until reconciled.
- Payer ≠ recipient: recipient gets the code, payer never needs it; out-of-zone recipient rejected.
- Scheduled orders cannot be placed outside opening hours; group cart locks at cutoff.
- Corporate credit limit and spending policies enforced server-side.
- Errand over budget cannot be delivered without customer-approved extra payment.
- Referral reward only after first delivered order; self-referral rejected.
- Promo cost lands in the correct funding account.
- AI support agent cannot trigger refunds or state changes.
- SOS event reaches operations with location within target time.
- Personalisation (§18.13): new customers get useful results without history; explicit dislikes and restrictions are respected; results match city, time and fulfilment method; out-of-stock items and closed merchants are removed; budget recommendations include required charges; orders for others don't change personal preferences; explanations match actual evidence; the assistant cannot invent prices or confirm nonexistent bookings, and cannot order, charge or book a ride without confirmation; merchant content cannot instruct the assistant; customers can disable personalisation and keep using the app; profiles are inaccessible to other users and merchants; pharmacy data never enters food/advertising profiles; items with incomplete allergen info are never shown as allergy-safe; sponsored items are labelled and filtered; prices never differ by person; AI failure falls back to normal browsing; fr/en flows work; Découvrir works on low-end phones and weak connections.
