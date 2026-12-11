import type { ScopeLevel } from '../generated/prisma/enums';
import type { I18nText } from '../rules/registry';

/**
 * Price registry (§16.38). Every price the code reads is declared here once;
 * the values live in the Pricing center (PriceChange versions) and the admin
 * screens are generated from these definitions. Code contains no prices.
 *
 * DEFAULT VALUES ARE PROPOSALS for the founder to review before launch. They
 * are amounts in minor units of the scope's country currency (XAF: 1 = 1 FCFA).
 */

export const PRICE_GROUPS = ['delivery', 'surcharges', 'parcels', 'pickupScheduling', 'commissions', 'partnerEarnings', 'cancellations'] as const;
export type PriceGroup = (typeof PRICE_GROUPS)[number];

/** Services (order types) a price can be limited to; "*" = all services of the type. */
export const MERCHANT_SERVICES = ['FOOD', 'GROCERY', 'SHOP', 'PHARMACY'] as const;
export const DELIVERY_SERVICES = [...MERCHANT_SERVICES, 'PARCEL'] as const;
export const ANY_SERVICE = '*';

export const PRICING_MODES = ['DISTANCE', 'ZONE_TO_ZONE', 'HYBRID'] as const;
export type PricingMode = (typeof PRICING_MODES)[number];

interface FieldBase {
  name: string;
  label: I18nText;
  /** Missing/null allowed. */
  optional?: boolean;
}
/** Amount in minor units (string in JSON). `min`/`max` are hard limits; the guard range needs explicit confirmation. */
export interface MoneyField extends FieldBase {
  kind: 'money';
  min: bigint;
  max: bigint;
  guardMin: bigint;
  guardMax: bigint;
}
/** Basis points (10 000 = 100 %). */
export interface BpsField extends FieldBase {
  kind: 'bps';
  min: number;
  max: number;
  guardMin: number;
  guardMax: number;
}
export interface IntegerField extends FieldBase {
  kind: 'integer';
  min: number;
  max: number;
  unit: I18nText;
}
export interface EnumField extends FieldBase {
  kind: 'enum';
  options: readonly string[];
}
/** Distance bands: [{ upToMeters, amountMinor }] ascending. */
export interface BandsField extends FieldBase {
  kind: 'bands';
  maxBands: number;
  guardMax: bigint;
}
export type PriceField = MoneyField | BpsField | IntegerField | EnumField | BandsField;

export type PriceValue = Record<string, unknown>;

export interface PriceTypeDefinition {
  key: string;
  group: PriceGroup;
  label: I18nText;
  description: I18nText;
  fields: readonly PriceField[];
  /** null = not applied unless someone sets it (e.g. surcharges are off by default). */
  default: PriceValue | null;
  scopes: readonly ScopeLevel[];
  services: readonly string[];
  permission: string;
  /** Any change needs a second approver (commissions, taxes). Otherwise only above the threshold rule. */
  alwaysSecondApproval: boolean;
  allowTimeWindows?: boolean;
}

const t = (fr: string, en: string): I18nText => ({ fr, en });
const XAF_MAX = 10_000_000n; // not-a-rule: hard ceiling to reject absurd typos (100x any plausible price)

const money = (name: string, label: I18nText, guardMax: bigint, opts: { optional?: boolean; allowNegative?: boolean; guardMin?: bigint } = {}): MoneyField => ({
  kind: 'money',
  name,
  label,
  min: opts.allowNegative ? -XAF_MAX : 0n,
  max: XAF_MAX,
  guardMin: opts.guardMin ?? (opts.allowNegative ? -guardMax : 0n),
  guardMax,
  optional: opts.optional,
});
const bps = (name: string, label: I18nText, guardMax: number, opts: { optional?: boolean; allowNegative?: boolean } = {}): BpsField => ({
  kind: 'bps',
  name,
  label,
  min: opts.allowNegative ? -10_000 : 0,
  max: 10_000,
  guardMin: opts.allowNegative ? -guardMax : 0,
  guardMax,
  optional: opts.optional,
});

const GEO_SCOPES: readonly ScopeLevel[] = ['COUNTRY', 'CITY', 'ZONE'];
const MERCHANT_SCOPES: readonly ScopeLevel[] = ['COUNTRY', 'CITY', 'MERCHANT_TYPE', 'MERCHANT', 'BRANCH'];

const FIXED = t('Montant fixe', 'Fixed amount');
const PERCENT = t('Pourcentage', 'Percentage');
const MINIMUM = t('Minimum', 'Minimum');
const MAXIMUM = t('Maximum', 'Maximum');

export const PRICE_TYPES: readonly PriceTypeDefinition[] = [
  {
    key: 'delivery.mode',
    group: 'delivery',
    label: t('Mode de tarification', 'Pricing mode'),
    description: t(
      'DISTANCE (base + km), ZONE_TO_ZONE (prix fixe entre quartiers) ou HYBRID (prix du quartier s’il existe, sinon distance) (§16.16).',
      'DISTANCE (base + per km), ZONE_TO_ZONE (fixed price between neighbourhoods) or HYBRID (neighbourhood price when defined, else distance) (§16.16).',
    ),
    fields: [{ kind: 'enum', name: 'mode', label: t('Mode', 'Mode'), options: PRICING_MODES }],
    default: { mode: 'DISTANCE' },
    scopes: ['COUNTRY', 'CITY'],
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'delivery.distanceFee',
    group: 'delivery',
    label: t('Frais de livraison à la distance', 'Delivery fee by distance'),
    description: t(
      'Base + prix au km de route (arrondi une fois), borné par un minimum et un maximum ; ou des tranches de distance si définies (§16.8). Zone = zone de départ.',
      'Base + price per road km (rounded once), between a minimum and a maximum; or distance bands when defined (§16.8). Zone = pickup zone.',
    ),
    fields: [
      money('baseMinor', t('Base', 'Base'), 5_000n),
      money('perKmMinor', t('Par km', 'Per km'), 1_000n),
      money('minimumMinor', MINIMUM, 5_000n),
      money('maximumMinor', MAXIMUM, 30_000n, { optional: true }),
      { kind: 'bands', name: 'bands', label: t('Tranches de distance', 'Distance bands'), maxBands: 20, guardMax: 30_000n, optional: true },
    ],
    default: { baseMinor: '500', perKmMinor: '150', minimumMinor: '500', maximumMinor: null, bands: null },
    scopes: GEO_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
    allowTimeWindows: true,
  },
  {
    key: 'delivery.sizeSupplement',
    group: 'delivery',
    label: t('Supplément taille', 'Size supplement'),
    description: t(
      'Ajouté selon la plus grande classe de taille de la commande ou du colis (§16.15, §16.38).',
      'Added for the largest size class in the order or parcel (§16.15, §16.38).',
    ),
    fields: [
      money('MEDIUM', t('Moyen', 'Medium'), 3_000n),
      money('LARGE', t('Grand', 'Large'), 5_000n),
      money('BULKY', t('Encombrant', 'Bulky'), 15_000n),
    ],
    default: { MEDIUM: '0', LARGE: '500', BULKY: '1500' },
    scopes: GEO_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'delivery.smallOrder',
    group: 'delivery',
    label: t('Frais de petite commande', 'Small-order fee'),
    description: t('Appliqué quand le panier est sous le seuil (§16.8).', 'Charged when the basket is below the threshold (§16.8).'),
    fields: [money('thresholdMinor', t('Seuil du panier', 'Basket threshold'), 20_000n), money('feeMinor', t('Frais', 'Fee'), 2_000n)],
    default: { thresholdMinor: '2000', feeMinor: '300' },
    scopes: MERCHANT_SCOPES,
    services: MERCHANT_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'delivery.serviceFee',
    group: 'delivery',
    label: t('Frais de service', 'Service fee'),
    description: t('Montant fixe + pourcentage du panier, borné (§16.8).', 'Fixed amount + percentage of the basket, bounded (§16.8).'),
    fields: [
      money('fixedMinor', FIXED, 2_000n),
      bps('percentBps', PERCENT, 1_000),
      money('minimumMinor', MINIMUM, 2_000n),
      money('maximumMinor', MAXIMUM, 10_000n, { optional: true }),
    ],
    default: { fixedMinor: '0', percentBps: 0, minimumMinor: '0', maximumMinor: null },
    scopes: MERCHANT_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  ...(['rain', 'night', 'peak'] as const).map(
    (kind): PriceTypeDefinition => ({
      key: `surcharge.${kind}`,
      group: 'surcharges',
      label: { rain: t('Supplément pluie', 'Rain surcharge'), night: t('Supplément nuit', 'Night surcharge'), peak: t('Supplément heure de pointe', 'Peak surcharge') }[kind],
      description: t(
        'Activé par zone avec début, fin et motif ; montant fixe + pourcentage des frais de livraison (§16.8).',
        'Switched on per zone with start, end and reason; fixed amount + percentage of the delivery fee (§16.8).',
      ),
      fields: [money('fixedMinor', FIXED, 1_000n), bps('percentBps', PERCENT, 5_000)],
      default: null,
      scopes: GEO_SCOPES,
      services: DELIVERY_SERVICES,
      permission: 'pricing.EDIT',
      alwaysSecondApproval: false,
      allowTimeWindows: true,
    }),
  ),
  {
    key: 'surcharge.cap',
    group: 'surcharges',
    label: t('Plafond des suppléments', 'Surcharge cap'),
    description: t(
      'Le total des suppléments ne dépasse ni ce montant ni ce pourcentage des frais de livraison (§16.8).',
      'Total surcharges never exceed this amount nor this percentage of the delivery fee (§16.8).',
    ),
    fields: [money('maxTotalMinor', t('Montant maximum', 'Maximum amount'), 3_000n), bps('maxPercentBps', t('Pourcentage maximum', 'Maximum percentage'), 10_000)],
    default: { maxTotalMinor: '1000', maxPercentBps: 5_000 },
    scopes: GEO_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'parcel.insurance',
    group: 'parcels',
    label: t('Assurance colis', 'Parcel insurance'),
    description: t(
      'Prime = pourcentage de la valeur déclarée (minimum) ; sans assurance, indemnisation plafonnée ; valeur déclarée maximum (§16.44).',
      'Premium = percentage of the declared value (with a minimum); without insurance, liability is capped; maximum declared value (§16.44).',
    ),
    fields: [
      bps('percentBps', PERCENT, 1_000),
      money('minimumMinor', MINIMUM, 2_000n),
      money('liabilityCapMinor', t('Plafond sans assurance', 'Liability cap without insurance'), 100_000n),
      money('maxDeclaredValueMinor', t('Valeur déclarée maximum', 'Maximum declared value'), 2_000_000n),
    ],
    default: { percentBps: 200, minimumMinor: '200', liabilityCapMinor: '25000', maxDeclaredValueMinor: '500000' },
    scopes: GEO_SCOPES,
    services: ['PARCEL'],
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'pickup.fee',
    group: 'pickupScheduling',
    label: t('Frais de retrait en boutique', 'Self-pickup fee'),
    description: t(
      'Peut être 0 (gratuit) ou une remise (négatif) pour encourager le retrait (§16.24).',
      'Can be 0 (free) or a discount (negative) to encourage pickup (§16.24).',
    ),
    fields: [money('fixedMinor', FIXED, 2_000n, { allowNegative: true }), bps('percentBps', PERCENT, 2_000, { allowNegative: true })],
    default: { fixedMinor: '0', percentBps: 0 },
    scopes: MERCHANT_SCOPES,
    services: MERCHANT_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'scheduling.fee',
    group: 'pickupScheduling',
    label: t('Frais de programmation', 'Scheduling fee'),
    description: t('Ajouté aux commandes programmées (§16.24).', 'Added to scheduled orders (§16.24).'),
    fields: [money('fixedMinor', FIXED, 2_000n, { allowNegative: true }), bps('percentBps', PERCENT, 2_000, { allowNegative: true })],
    default: { fixedMinor: '0', percentBps: 0 },
    scopes: MERCHANT_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'commission.merchant',
    group: 'commissions',
    label: t('Commission marchand', 'Merchant commission'),
    description: t(
      'Pourcentage du panier + montant fixe par commande, par type de marchand, marchand ou boutique. Toute modification exige un second validateur (§16.38).',
      'Percentage of the basket + fixed amount per order, by merchant type, merchant or branch. Every change needs a second approver (§16.38).',
    ),
    fields: [bps('percentBps', PERCENT, 3_000), money('fixedMinor', FIXED, 1_000n)],
    default: { percentBps: 1_500, fixedMinor: '0' },
    scopes: MERCHANT_SCOPES,
    services: MERCHANT_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: true,
  },
  {
    key: 'riderPay.delivery',
    group: 'partnerEarnings',
    label: t('Rémunération livreur par livraison', 'Rider pay per delivery'),
    description: t(
      'Base + prix au km + attente au-delà des minutes gratuites, avec un minimum garanti (§16.38).',
      'Base + per km + waiting beyond the free minutes, with a guaranteed minimum (§16.38).',
    ),
    fields: [
      money('baseMinor', t('Base', 'Base'), 3_000n),
      money('perKmMinor', t('Par km', 'Per km'), 500n),
      money('minimumMinor', t('Minimum garanti', 'Guaranteed minimum'), 3_000n),
      money('waitingPerMinuteMinor', t('Attente par minute', 'Waiting per minute'), 200n),
      { kind: 'integer', name: 'freeWaitingMinutes', label: t('Minutes d’attente gratuites', 'Free waiting minutes'), min: 0, max: 60, unit: t('minutes', 'minutes') },
    ],
    default: { baseMinor: '400', perKmMinor: '100', minimumMinor: '500', waitingPerMinuteMinor: '25', freeWaitingMinutes: 5 },
    scopes: GEO_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
  {
    key: 'cancellation.fees',
    group: 'cancellations',
    label: t('Frais d’annulation et compensations', 'Cancellation fees and compensation'),
    description: t(
      'Ce que paie le client qui annule tard ou ne vient pas, et ce que reçoivent le marchand (repas déjà préparés) et le livreur (course annulée après son affectation) (§16.26).',
      'What a customer pays for a late cancellation or a no-show, and what the merchant (meals already prepared) and the rider (job cancelled after assignment) receive (§16.26).',
    ),
    fields: [
      bps('preparingItemsBps', t('Articles, après le délai gratuit (en préparation)', 'Items, after the free window (preparing)'), 10_000),
      bps('readyItemsBps', t('Articles, commande prête ou livreur affecté', 'Items, order ready or rider assigned'), 10_000),
      bps('deliveryFeeBps', t('Frais de livraison, livreur affecté', 'Delivery fee, rider assigned'), 10_000),
      bps('pickupNoShowBps', t('Articles, retrait non récupéré', 'Items, pickup not collected'), 10_000),
      money('parcelArrivedFeeMinor', t('Colis : livreur déjà chez l’expéditeur', 'Parcel: rider already at the sender'), 2_000n),
      money('failedReturnFeeMinor', t('Livraison échouée : retour des articles', 'Failed delivery: returning the items'), 2_000n),
      bps('merchantShareBps', t('Part des frais d’articles versée au marchand', 'Share of the item fee paid to the merchant'), 10_000),
      money('riderCompensationMinor', t('Compensation livreur', 'Rider compensation'), 2_000n),
    ],
    default: {
      preparingItemsBps: 5_000,
      readyItemsBps: 10_000,
      deliveryFeeBps: 5_000,
      pickupNoShowBps: 5_000,
      parcelArrivedFeeMinor: '300',
      failedReturnFeeMinor: '0',
      merchantShareBps: 10_000,
      riderCompensationMinor: '300',
    },
    scopes: GEO_SCOPES,
    services: DELIVERY_SERVICES,
    permission: 'pricing.EDIT',
    alwaysSecondApproval: false,
  },
];

const byKey = new Map(PRICE_TYPES.map((p) => [p.key, p]));
if (byKey.size !== PRICE_TYPES.length) throw new Error('Duplicate price type key');

export function getPriceType(key: string): PriceTypeDefinition | undefined {
  return byKey.get(key);
}

/** Neighbourhood price matrix (§16.16): one per city × delivery service. */
export const MATRIX_SERVICES = DELIVERY_SERVICES;
export const MATRIX_PERMISSION = 'pricing.EDIT';
export const MATRIX_GUARD_MAX = 30_000n; // not-a-rule: guard range for a single neighbourhood price
