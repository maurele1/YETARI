import type { I18nText } from './types';

/**
 * Module registry (§16.52). Each module is a master switch stored as the rule
 * `module.<id>` (ON | OFF | DRAIN) at platform → country → city → zone level.
 *
 * - dependsOn: every listed module must be available.
 * - dependsOnAnyOf: for each group, at least one listed module must be available.
 * - pilotDefault: platform default, matching the Douala pilot scope (CLAUDE.md §1A).
 *
 * Adding a module: declare it here (it then appears in admin and in the switch
 * matrix test automatically).
 */
export interface ModuleDefinition {
  id: string;
  kind: 'core' | 'service' | 'payment' | 'channel' | 'growth' | 'ai' | 'booking' | 'app';
  name: I18nText;
  /** What users see when it is off (§16.52 "When switched off"). */
  whenOff: I18nText;
  dependsOn: readonly string[];
  dependsOnAnyOf?: readonly (readonly string[])[];
  pilotDefault: 'ON' | 'OFF';
}

const m = (
  id: string,
  kind: ModuleDefinition['kind'],
  fr: string,
  en: string,
  dependsOn: string[],
  pilotDefault: 'ON' | 'OFF',
  whenOffFr: string,
  whenOffEn: string,
  dependsOnAnyOf?: string[][],
): ModuleDefinition => ({
  id,
  kind,
  name: { fr, en },
  whenOff: { fr: whenOffFr, en: whenOffEn },
  dependsOn,
  pilotDefault,
  ...(dependsOnAnyOf ? { dependsOnAnyOf } : {}),
});

const HIDDEN = ['Masqué', 'Hidden'] as const;

export const MODULES: readonly ModuleDefinition[] = [
  // Shared core
  m('orderingCore', 'core', 'Commandes (socle)', 'Ordering core', [], 'ON', 'Aucune nouvelle commande', 'No new orders'),
  m('deliveryDispatch', 'core', 'Dispatch livraison', 'Delivery dispatch', [], 'ON', 'Aucune nouvelle livraison', 'No new deliveries'),
  m('paymentsCore', 'core', 'Paiements (socle)', 'Payments core', [], 'ON', 'Paiements indisponibles', 'Payments unavailable'),
  m('pricing', 'core', 'Tarification (socle)', 'Pricing core', [], 'ON', 'Promotions masquées', 'Promotions hidden'),
  m('invoices', 'core', 'Factures', 'Invoices', [], 'ON', ...HIDDEN),
  m('privateFiles', 'core', 'Fichiers privés', 'Private files', [], 'ON', ...HIDDEN),
  m('deposits', 'core', 'Consignes', 'Deposits', [], 'OFF', ...HIDDEN),
  m('ridesDispatch', 'core', 'Dispatch trajets', 'Ride dispatch', [], 'OFF', 'Trajets masqués', 'Rides hidden'),
  m('bookingCore', 'core', 'Réservations (socle)', 'Booking core', [], 'OFF', 'Réservations masquées', 'Bookings hidden'),
  m('aiProvider', 'core', 'Fournisseur IA', 'AI provider', [], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),

  // Services
  m('restaurantDelivery', 'service', 'Livraison de repas', 'Restaurant delivery', ['orderingCore', 'deliveryDispatch'], 'ON', 'Onglet Restaurants « Indisponible »', 'Restaurant tab shows "Unavailable"'),
  m('grocery', 'service', 'Courses', 'Grocery', ['orderingCore'], 'ON', 'Catégorie masquée', 'Category hidden'),
  m('shops', 'service', 'Boutiques', 'Shops and boutiques', ['orderingCore'], 'ON', 'Catégorie masquée', 'Category hidden'),
  m('pickup', 'service', 'Retrait en boutique', 'Pickup', ['orderingCore'], 'ON', 'Option masquée au paiement', 'Option hidden at checkout'),
  m('dineIn', 'service', 'Sur place', 'Dine-in', ['orderingCore'], 'OFF', 'Option masquée ; réservations existantes honorées', 'Option hidden; existing reservations honoured'),
  m('scheduling', 'service', 'Programmation', 'Scheduling', ['orderingCore'], 'OFF', '« Maintenant » uniquement', '"Now" only'),
  m('parcels', 'service', 'Colis', 'Parcels', ['deliveryDispatch'], 'ON', 'Onglet Colis masqué', 'Parcel tab hidden'),
  m('sellerCod', 'service', 'Vendeurs (paiement à la livraison)', 'Seller COD', ['parcels'], 'OFF', 'Outils vendeur en lecture seule', 'Seller tools read-only'),
  m('errands', 'service', 'Courses à la demande', 'Errands', ['deliveryDispatch', 'paymentsCore'], 'OFF', ...HIDDEN),
  m('pharmacy', 'service', 'Pharmacie', 'Pharmacy', ['orderingCore', 'privateFiles'], 'OFF', 'Masqué ; ordonnances gardées privées', 'Hidden; prescriptions kept private'),
  m('gas', 'service', 'Gaz', 'Gas', ['orderingCore', 'deposits'], 'OFF', 'Masqué ; remboursement des consignes possible', 'Hidden; deposit refunds still possible'),
  m('ridesMoto', 'service', 'Trajets moto', 'Moto rides', ['ridesDispatch', 'appDriver'], 'OFF', 'Classe masquée', 'Class hidden'),
  m('ridesTricycle', 'service', 'Trajets tricycle', 'Tricycle rides', ['ridesDispatch', 'appDriver'], 'OFF', 'Classe masquée', 'Class hidden'),
  m('ridesCarEco', 'service', 'Trajets voiture Éco', 'Car Eco rides', ['ridesDispatch', 'appDriver'], 'OFF', 'Classe masquée', 'Class hidden'),
  m('ridesCarComfort', 'service', 'Trajets voiture Confort', 'Car Comfort rides', ['ridesDispatch', 'appDriver'], 'OFF', 'Classe masquée', 'Class hidden'),
  m('ridesCarXl', 'service', 'Trajets voiture XL', 'Car XL rides', ['ridesDispatch', 'appDriver'], 'OFF', 'Classe masquée', 'Class hidden'),
  m('linkedTransport', 'service', 'Repas + Trajet', 'Linked transport', ['ridesDispatch'], 'OFF', 'Offre de transport non affichée', 'Transport offer not shown', [['pickup', 'dineIn']]),

  // Payments (each method separately)
  m('payByRelative', 'payment', 'Faire payer par un proche', 'Pay by a relative', ['invoices', 'paymentsCore'], 'OFF', 'Option masquée ; liens existants désactivés', 'Option hidden; existing links disabled'),
  m('payCash', 'payment', 'Espèces', 'Cash', ['paymentsCore'], 'ON', 'Moyen masqué', 'Method hidden'),
  m('payMtnMomo', 'payment', 'MTN Mobile Money', 'MTN Mobile Money', ['paymentsCore'], 'ON', 'Moyen masqué', 'Method hidden'),
  m('payOrangeMoney', 'payment', 'Orange Money', 'Orange Money', ['paymentsCore'], 'ON', 'Moyen masqué', 'Method hidden'),
  m('payCard', 'payment', 'Carte bancaire', 'Card', ['paymentsCore'], 'OFF', 'Moyen masqué', 'Method hidden'),
  m('payBankTransfer', 'payment', 'Virement bancaire', 'Bank transfer', ['paymentsCore'], 'OFF', 'Moyen masqué', 'Method hidden'),
  m('payDiaspora', 'payment', 'Partenaires diaspora', 'Diaspora partners', ['paymentsCore'], 'OFF', 'Moyen masqué', 'Method hidden'),
  m('payAureliusPay', 'payment', 'Aurelius Pay', 'Aurelius Pay', ['paymentsCore'], 'OFF', 'Moyen masqué', 'Method hidden'),

  // Channels
  m('whatsappOrdering', 'channel', 'Commande WhatsApp', 'WhatsApp ordering', ['orderingCore'], 'OFF', 'Répond « service indisponible » avec le lien de l’app', 'Replies "service unavailable" with app link'),
  m('ussd', 'channel', 'USSD', 'USSD', ['orderingCore'], 'OFF', 'Répond « service indisponible »', 'Replies "service unavailable"'),
  m('webOrdering', 'channel', 'Commande web', 'Web ordering', ['orderingCore'], 'ON', 'Répond « service indisponible » avec le lien de l’app', 'Replies "service unavailable" with app link'),

  // Growth
  m('diasporaOrdering', 'growth', 'Commande depuis l’étranger', 'Diaspora ordering', ['orderingCore', 'paymentsCore'], 'OFF', ...HIDDEN),
  m('corporateAccounts', 'growth', 'Comptes entreprise', 'Corporate accounts', ['orderingCore', 'paymentsCore'], 'OFF', ...HIDDEN),
  m('groupOrders', 'growth', 'Commandes groupées', 'Group orders', ['orderingCore', 'paymentsCore'], 'OFF', ...HIDDEN),
  m('referrals', 'growth', 'Parrainage', 'Referrals', ['pricing'], 'OFF', 'Masqué ; crédits acquis valides', 'Hidden; earned credits stay valid'),
  m('pass', 'growth', 'Pass', 'Pass', ['pricing'], 'OFF', 'Masqué ; crédits acquis valides', 'Hidden; earned credits stay valid'),
  m('promotions', 'growth', 'Promotions', 'Promotions', ['pricing'], 'OFF', 'Masqué ; crédits acquis valides', 'Hidden; earned credits stay valid'),
  m('sponsoredPlacements', 'growth', 'Mises en avant sponsorisées', 'Sponsored placements', ['pricing'], 'OFF', ...HIDDEN),

  // AI
  m('aiSupport', 'ai', 'Support IA', 'AI support', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),
  m('aiInsights', 'ai', 'AI Insights', 'AI Insights', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),
  m('personalisation', 'ai', 'Personnalisation', 'Personalisation', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),
  m('aiAssistant', 'ai', 'Assistant IA', 'AI assistant', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),
  m('discover', 'ai', 'Découvrir', 'Discover', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),
  m('habitReminders', 'ai', 'Rappels', 'Reminders', ['aiProvider'], 'OFF', 'Parcours normaux uniquement', 'Normal flows only'),

  // Services & Réservations (§18A) — OFF for the pilot
  m('hotels', 'booking', 'Hôtels', 'Hotels', ['bookingCore', 'paymentsCore'], 'OFF', 'Section masquée ; réservations existantes honorées', 'Section hidden; existing bookings honoured'),
  m('healthAppointments', 'booking', 'Santé', 'Health appointments', ['bookingCore', 'paymentsCore'], 'OFF', 'Section masquée ; réservations existantes honorées', 'Section hidden; existing bookings honoured'),
  m('technicians', 'booking', 'Techniciens', 'Technicians', ['bookingCore', 'paymentsCore'], 'OFF', 'Section masquée ; réservations existantes honorées', 'Section hidden; existing bookings honoured'),
  m('partnerSubscriptionFees', 'booking', 'Abonnement partenaire', 'Partner subscription fees', ['bookingCore', 'paymentsCore'], 'OFF', 'Frais non appliqués', 'Fee not applied'),
  m('customerBookingFees', 'booking', 'Frais de réservation client', 'Customer booking fees', ['bookingCore', 'paymentsCore'], 'OFF', 'Frais non appliqués', 'Fee not applied'),

  // Whole apps (maintenance mode)
  m('appCustomer', 'app', 'App YETARI', 'YETARI app', [], 'ON', 'Message de maintenance', 'Maintenance message'),
  m('appRider', 'app', 'App YETARI Rider', 'YETARI Rider app', [], 'ON', 'Message de maintenance', 'Maintenance message'),
  m('appDriver', 'app', 'App YETARI Driver', 'YETARI Driver app', [], 'OFF', 'Message de maintenance', 'Maintenance message'),
  m('appPartner', 'app', 'App YETARI Partner', 'YETARI Partner app', [], 'ON', 'Message de maintenance', 'Maintenance message'),
];

export const MODULE_IDS = MODULES.map((x) => x.id);
export const moduleById = new Map(MODULES.map((x) => [x.id, x]));
export const moduleRuleKey = (id: string) => `module.${id}`;
export const MODULE_STATES = ['ON', 'OFF', 'DRAIN'] as const;
export type ModuleState = (typeof MODULE_STATES)[number];

/** App name → module id, for the maintenance notice rules. */
export const APP_MODULES = {
  customer: 'appCustomer',
  rider: 'appRider',
  driver: 'appDriver',
  partner: 'appPartner',
} as const;
export type AppName = keyof typeof APP_MODULES;
