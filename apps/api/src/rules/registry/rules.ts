import { MODULES, MODULE_STATES, APP_MODULES, moduleRuleKey } from './modules';
import type { RuleDefinition, ScopeLevel } from './types';

/**
 * Rule registry (§16.39). Every business constant the code reads is declared
 * here exactly once. Admin screens are generated from it, and
 * `pnpm check:constants` fails CI if code reads an unregistered key or adds a
 * magic number in business code.
 *
 * DEFAULT VALUES ARE PROPOSALS: the founder reviews every default before launch
 * (BUILD_PLAN "Things only you do"). Ranges marked "floor" are locked security
 * minimums (see ../locked-protections.ts): admin can tighten, never loosen.
 */

const GEO: readonly ScopeLevel[] = ['PLATFORM', 'COUNTRY', 'CITY', 'ZONE'];
const COUNTRY_DOWN: readonly ScopeLevel[] = ['COUNTRY', 'CITY', 'ZONE'];
const MINUTE = 60;
const HOUR = 60 * MINUTE;

const moduleRules: RuleDefinition[] = MODULES.map((mod) => ({
  key: moduleRuleKey(mod.id),
  group: 'services',
  type: 'enum',
  options: MODULE_STATES,
  default: mod.pilotDefault,
  label: mod.name,
  description: {
    fr: `Interrupteur du module. Si coupé : ${mod.whenOff.fr}. DRAIN : plus de nouvelles demandes, l’existant se termine.`,
    en: `Module master switch. When off: ${mod.whenOff.en}. DRAIN: no new work, current work finishes.`,
  },
  scopes: GEO,
  permission: 'switches.manage',
  requiresSecondApproval: false,
  allowTimeWindows: true,
}));

const appNoticeRules: RuleDefinition[] = Object.entries(APP_MODULES).map(([app, moduleId]) => ({
  key: `app.${app}.maintenanceNotice`,
  group: 'services',
  type: 'notice',
  default: null,
  label: { fr: `Message de maintenance (${app})`, en: `Maintenance notice (${app})` },
  description: {
    fr: `Message affiché quand le module ${moduleId} est coupé, avec l’heure de retour prévue.`,
    en: `Message shown when module ${moduleId} is off, with the expected return time.`,
  },
  scopes: ['PLATFORM', 'COUNTRY'],
  permission: 'switches.manage',
  requiresSecondApproval: false,
}));

/** Feature flags from §3 that are not whole modules. All default off unless the pilot needs them. */
const FLAGS: Array<[string, string, string, boolean]> = [
  ['cashOnDelivery', 'Paiement en espèces à la livraison', 'Cash on delivery', false],
  ['payAtDoorOnline', 'Paiement mobile money à la porte', 'Mobile money at the door', false],
  ['landmarkNotes', 'Notes de repère', 'Landmark notes', true],
  ['batching', 'Regroupement de livraisons', 'Delivery batching', false],
  ['voiceNotes', 'Notes vocales', 'Voice notes', false],
  ['lowDataWeb', 'Web basse consommation', 'Low-data web', false],
  ['riderInstantPayout', 'Paiement instantané livreur', 'Rider instant payout', false],
  ['riderIncentives', 'Primes livreur', 'Rider incentives', false],
  ['riderSafety', 'Sécurité livreur', 'Rider safety', false],
  ['returnRideSuggestion', 'Suggestion de trajet retour', 'Return ride suggestion', false],
  ['priceOffers', 'Offres de prix (trajets)', 'Ride price offers', false],
  ['womenDriverPreference', 'Préférence conductrice', 'Women driver preference', false],
  ['scheduledRides', 'Trajets programmés', 'Scheduled rides', false],
  ['multiMerchantOrders', 'Commandes multi-boutiques', 'Multi-merchant orders', false],
  ['aureliusPayWallet', 'Portefeuille Aurelius Pay', 'Aurelius Pay wallet', false],
];

const flagRules: RuleDefinition[] = FLAGS.map(([id, fr, en, def]) => ({
  key: `flag.${id}`,
  group: 'services',
  type: 'boolean',
  default: def,
  label: { fr, en },
  description: { fr: `Fonctionnalité : ${fr}.`, en: `Feature: ${en}.` },
  scopes: GEO,
  permission: 'switches.manage',
  requiresSecondApproval: id === 'cashOnDelivery' || id === 'aureliusPayWallet',
}));

const coreRules: RuleDefinition[] = [
  // Services & switches
  {
    key: 'services.readiness.minApprovedPartners',
    group: 'services',
    type: 'integer',
    default: 10,
    min: 0,
    max: 1000,
    label: { fr: 'Partenaires approuvés minimum', en: 'Minimum approved partners' },
    description: {
      fr: 'Un service n’est proposé dans une zone que si ce nombre de partenaires éligibles est approuvé (§16.29).',
      en: 'A service is offered in a zone only when this many eligible partners are approved (§16.29).',
    },
    scopes: GEO,
    permission: 'rules.services.manage',
    requiresSecondApproval: false,
  },
  {
    key: 'services.readiness.minOnlinePartners',
    group: 'services',
    type: 'integer',
    default: 2,
    min: 0,
    max: 500,
    label: { fr: 'Partenaires en ligne minimum', en: 'Minimum online partners' },
    description: {
      fr: 'En dessous, le service est affiché « temporairement indisponible » (§16.29).',
      en: 'Below this, the service shows as "temporarily unavailable" (§16.29).',
    },
    scopes: GEO,
    permission: 'rules.services.manage',
    requiresSecondApproval: false,
    allowTimeWindows: true,
  },
  // Orders & quotes
  {
    key: 'orders.quoteValidity',
    group: 'orders',
    type: 'duration',
    default: 10 * MINUTE,
    min: MINUTE,
    max: HOUR,
    label: { fr: 'Validité d’un devis', en: 'Quote validity' },
    description: {
      fr: 'Durée pendant laquelle un devis accepté reste valable (§16.7).',
      en: 'How long an accepted quote stays valid (§16.7).',
    },
    scopes: GEO,
    permission: 'rules.orders.manage',
    requiresSecondApproval: false,
  },
  {
    key: 'orders.merchantAcceptanceTimeout',
    group: 'orders',
    type: 'duration',
    default: 5 * MINUTE,
    min: MINUTE,
    max: 30 * MINUTE,
    label: { fr: 'Délai d’acceptation marchand', en: 'Merchant acceptance timeout' },
    description: {
      fr: 'Au-delà, alerte au support puis annulation automatique (§5.2).',
      en: 'After this, support is alerted, then the order is auto-cancelled (§5.2).',
    },
    scopes: GEO,
    permission: 'rules.orders.manage',
    requiresSecondApproval: false,
    allowTimeWindows: true,
  },
  {
    key: 'orders.unpaidAutoCancel',
    group: 'orders',
    type: 'duration',
    default: 15 * MINUTE,
    min: 2 * MINUTE,
    max: 2 * HOUR,
    label: { fr: 'Annulation des commandes non payées', en: 'Unpaid order auto-cancel' },
    description: {
      fr: 'Une commande créée mais non payée est annulée après ce délai (§5.2).',
      en: 'A created but unpaid order is cancelled after this delay (§5.2).',
    },
    scopes: GEO,
    permission: 'rules.orders.manage',
    requiresSecondApproval: false,
  },
  // Dispatch
  {
    key: 'dispatch.offerTimeout',
    group: 'dispatch',
    type: 'duration',
    default: 30,
    min: 10,
    max: 2 * MINUTE,
    label: { fr: 'Délai de réponse à une offre', en: 'Offer response timeout' },
    description: {
      fr: 'Temps laissé au livreur pour accepter une offre avant de la proposer à un autre (§9).',
      en: 'Time a rider has to accept an offer before it goes to someone else (§9).',
    },
    scopes: GEO,
    permission: 'rules.dispatch.manage',
    requiresSecondApproval: false,
    allowTimeWindows: true,
  },
  {
    key: 'dispatch.startRadiusMeters',
    group: 'dispatch',
    type: 'integer',
    default: 2000,
    min: 200,
    max: 20000,
    unit: { fr: 'mètres', en: 'metres' },
    label: { fr: 'Rayon de recherche initial', en: 'Start search radius' },
    description: { fr: 'Rayon de la première recherche de livreurs (§9).', en: 'Radius of the first rider search (§9).' },
    scopes: GEO,
    permission: 'rules.dispatch.manage',
    requiresSecondApproval: false,
    allowTimeWindows: true,
  },
  {
    key: 'dispatch.maxRadiusMeters',
    group: 'dispatch',
    type: 'integer',
    default: 8000,
    min: 500,
    max: 50000,
    unit: { fr: 'mètres', en: 'metres' },
    label: { fr: 'Rayon de recherche maximum', en: 'Maximum search radius' },
    description: { fr: 'Rayon maximum avant escalade au support (§9).', en: 'Largest radius before escalating to support (§9).' },
    scopes: GEO,
    permission: 'rules.dispatch.manage',
    requiresSecondApproval: false,
  },
  {
    key: 'dispatch.locationFreshness',
    group: 'dispatch',
    type: 'duration',
    default: 2 * MINUTE,
    min: 15,
    max: 15 * MINUTE,
    label: { fr: 'Fraîcheur de la position', en: 'Location freshness' },
    description: {
      fr: 'Une position plus ancienne n’est pas utilisée pour le dispatch (§9, §12.3).',
      en: 'Older positions are not used for dispatch (§9, §12.3).',
    },
    scopes: GEO,
    permission: 'rules.dispatch.manage',
    requiresSecondApproval: false,
  },
  // Money
  {
    key: 'money.cashRoundingStep',
    group: 'money',
    type: 'integer',
    default: 0,
    min: 0,
    max: 100,
    unit: { fr: 'unités de la devise', en: 'currency units' },
    label: { fr: 'Pas d’arrondi espèces', en: 'Cash rounding step' },
    description: {
      fr: 'Arrondi du total final des commandes payées en espèces (0 = aucun). À décider par le fondateur (§4).',
      en: 'Rounding of the final total of cash orders (0 = none). To be decided by the founder (§4).',
    },
    scopes: ['COUNTRY'],
    permission: 'rules.money.manage',
    requiresSecondApproval: true,
  },
  {
    key: 'money.riderCashLimit',
    group: 'money',
    type: 'money',
    default: { amountMinor: '0' },
    minMinor: '0',
    maxMinor: '1000000',
    label: { fr: 'Plafond d’espèces livreur', en: 'Rider cash limit' },
    description: {
      fr: 'Espèces maximum qu’un livreur peut détenir avant remise (§8.2). Utilisé seulement si le paiement à la livraison est réactivé.',
      en: 'Maximum cash a rider may hold before remitting (§8.2). Only used if cash on delivery is re-enabled.',
    },
    scopes: COUNTRY_DOWN,
    permission: 'rules.money.manage',
    requiresSecondApproval: true,
  },
  // Sign-in & security (within locked floors)
  {
    key: 'security.otp.expiry',
    group: 'security',
    type: 'duration',
    default: 5 * MINUTE,
    min: MINUTE,
    max: 10 * MINUTE, // floor: SECURITY_FLOORS
    label: { fr: 'Expiration du code SMS', en: 'OTP expiry' },
    description: {
      fr: 'Durée de validité d’un code de connexion. Ne peut pas dépasser 10 minutes (protection verrouillée).',
      en: 'How long a sign-in code is valid. Cannot exceed 10 minutes (locked protection).',
    },
    scopes: ['PLATFORM', 'COUNTRY'],
    permission: 'rules.security.manage',
    requiresSecondApproval: true,
  },
  {
    key: 'security.otp.maxAttempts',
    group: 'security',
    type: 'integer',
    default: 5,
    min: 3,
    max: 10, // floor: SECURITY_FLOORS
    unit: { fr: 'essais', en: 'attempts' },
    label: { fr: 'Essais de code maximum', en: 'Maximum code attempts' },
    description: {
      fr: 'Nombre d’essais avant blocage temporaire (§10.2).',
      en: 'Attempts before a temporary lock (§10.2).',
    },
    scopes: ['PLATFORM', 'COUNTRY'],
    permission: 'rules.security.manage',
    requiresSecondApproval: true,
  },
  {
    key: 'security.pin.lockoutAttempts',
    group: 'security',
    type: 'integer',
    default: 5,
    min: 3,
    max: 10, // floor: lockout cannot be turned off
    unit: { fr: 'essais', en: 'attempts' },
    label: { fr: 'Essais de PIN avant blocage', en: 'PIN attempts before lockout' },
    description: {
      fr: 'Le blocage du PIN ne peut pas être désactivé (protection verrouillée).',
      en: 'PIN lockout cannot be turned off (locked protection).',
    },
    scopes: ['PLATFORM', 'COUNTRY'],
    permission: 'rules.security.manage',
    requiresSecondApproval: true,
  },
  // Privacy
  {
    key: 'privacy.phoneVisibilityGrace',
    group: 'privacy',
    type: 'duration',
    default: HOUR,
    min: 0,
    max: 24 * HOUR,
    label: { fr: 'Visibilité du numéro après livraison', en: 'Phone visibility after delivery' },
    description: {
      fr: 'Durée pendant laquelle le livreur peut encore appeler le client après la livraison (§16.6).',
      en: 'How long the rider can still call the customer after delivery (§16.6).',
    },
    scopes: ['PLATFORM', 'COUNTRY'],
    permission: 'rules.privacy.manage',
    requiresSecondApproval: false,
  },
];

export const RULES: readonly RuleDefinition[] = [...moduleRules, ...appNoticeRules, ...flagRules, ...coreRules];
