/**
 * Permission catalogue (§16.25): `<module>.<ACTION>`, plus separate
 * permissions for sensitive data. Positions (StaffRole) are sets of these;
 * the Owner position holds `*`. Every later step adds its modules here.
 */
export const ACTIONS = ['VIEW', 'EDIT', 'APPROVE', 'EXPORT'] as const;
export type PermissionAction = (typeof ACTIONS)[number];

interface CatalogueEntry {
  module: string;
  actions: readonly PermissionAction[];
  label: { fr: string; en: string };
}

const ALL = ACTIONS;
const VE = ['VIEW', 'EDIT'] as const;
const VEA = ['VIEW', 'EDIT', 'APPROVE'] as const;

export const PERMISSION_CATALOGUE: readonly CatalogueEntry[] = [
  { module: 'team', actions: VEA, label: { fr: 'Équipe et accès', en: 'Team and access' } },
  { module: 'audit', actions: ['VIEW', 'EXPORT'], label: { fr: "Journal d'audit", en: 'Audit log' } },
  { module: 'settings', actions: VE, label: { fr: 'Paramètres de la plateforme', en: 'Platform settings' } },
  { module: 'rules', actions: VEA, label: { fr: 'Centre des règles', en: 'Rules center' } },
  { module: 'switches', actions: VEA, label: { fr: 'Modules (interrupteurs)', en: 'Module switches' } },
  { module: 'geo', actions: VE, label: { fr: 'Pays, villes et zones', en: 'Countries, cities and zones' } },
  { module: 'languages', actions: VE, label: { fr: 'Langues', en: 'Languages' } },
  { module: 'legal', actions: VE, label: { fr: 'Textes légaux', en: 'Legal texts' } },
  { module: 'operations', actions: VEA, label: { fr: 'Règles opérationnelles', en: 'Operational rules' } },
  { module: 'security', actions: VEA, label: { fr: 'Règles de sécurité', en: 'Security rules' } },
  { module: 'privacy', actions: VEA, label: { fr: 'Confidentialité', en: 'Privacy' } },
  { module: 'orders', actions: ALL, label: { fr: 'Commandes', en: 'Orders' } },
  { module: 'dispatch', actions: VEA, label: { fr: 'Dispatch', en: 'Dispatch' } },
  { module: 'riders', actions: ALL, label: { fr: 'Livreurs', en: 'Riders' } },
  { module: 'drivers', actions: ALL, label: { fr: 'Chauffeurs', en: 'Drivers' } },
  { module: 'merchants', actions: ALL, label: { fr: 'Marchands et boutiques', en: 'Merchants and stores' } },
  { module: 'catalogue', actions: VEA, label: { fr: 'Modération du catalogue', en: 'Catalogue moderation' } },
  { module: 'customers', actions: ALL, label: { fr: 'Clients', en: 'Customers' } },
  { module: 'support', actions: ALL, label: { fr: 'Support et dossiers', en: 'Support and cases' } },
  { module: 'refunds', actions: VEA, label: { fr: 'Remboursements', en: 'Refunds' } },
  { module: 'credits', actions: VEA, label: { fr: 'Crédits clients', en: 'Customer credits' } },
  { module: 'reviews', actions: VEA, label: { fr: 'Avis', en: 'Reviews' } },
  { module: 'finance', actions: ALL, label: { fr: 'Finance et rapprochement', en: 'Finance and reconciliation' } },
  { module: 'payouts', actions: ALL, label: { fr: 'Versements', en: 'Payouts' } },
  { module: 'invoices', actions: ALL, label: { fr: 'Factures', en: 'Invoices' } },
  { module: 'pricing', actions: ALL, label: { fr: 'Centre des prix', en: 'Pricing center' } },
  { module: 'onboarding', actions: ALL, label: { fr: 'Candidatures et vérifications', en: 'Applications and checks' } },
  { module: 'waivers', actions: VEA, label: { fr: 'Dérogations', en: 'Waivers' } },
  { module: 'safety', actions: VEA, label: { fr: 'Sécurité et SOS', en: 'Safety and SOS' } },
  { module: 'flags', actions: VEA, label: { fr: 'Signalements partenaires', en: 'Partner flags' } },
  { module: 'marketing', actions: VEA, label: { fr: 'Marketing et promotions', en: 'Marketing and promotions' } },
  { module: 'reports', actions: ['VIEW', 'EXPORT'], label: { fr: 'Rapports', en: 'Reports' } },
  { module: 'personalData', actions: ['VIEW'], label: { fr: 'Données personnelles', en: 'Personal data' } },
  { module: 'idDocuments', actions: ['VIEW'], label: { fr: "Pièces d'identité", en: 'ID documents' } },
  { module: 'phoneNumbers', actions: ['VIEW'], label: { fr: 'Numéros de téléphone', en: 'Phone numbers' } },
];

export const ALL_PERMISSIONS: readonly string[] = PERMISSION_CATALOGUE.flatMap((e) =>
  e.actions.map((a) => `${e.module}.${a}`),
);
const KNOWN = new Set(ALL_PERMISSIONS);
export const WILDCARD = '*';

export function isKnownPermission(p: string): boolean {
  return p === WILDCARD || KNOWN.has(p);
}

/** Every permission in `perms` exists in the catalogue. */
export function assertKnownPermissions(perms: readonly string[]): void {
  const unknown = perms.filter((p) => !isKnownPermission(p));
  if (unknown.length > 0) throw new Error(`Unknown permission(s): ${unknown.join(', ')}`);
}

function allOf(module: string): string[] {
  const e = PERMISSION_CATALOGUE.find((x) => x.module === module);
  if (!e) throw new Error(`Unknown module ${module}`);
  return e.actions.map((a) => `${module}.${a}`);
}
const view = (...modules: string[]) => modules.map((m) => `${m}.VIEW`);

export interface PositionTemplate {
  key: string;
  name: { fr: string; en: string };
  permissions: string[];
  requiresOwnerConfirmation: boolean;
  /** Placeholder money limits (minor units); the founder sets the real ones in Team settings. */
  moneyLimits: Record<string, Record<string, string>>;
}

/** Ready-made positions (§16.25). Seeded once; the founder can edit them afterwards (except Owner). */
export const POSITION_TEMPLATES: readonly PositionTemplate[] = [
  {
    key: 'owner',
    name: { fr: 'Propriétaire / Super admin', en: 'Owner / Super admin' },
    permissions: [WILDCARD],
    requiresOwnerConfirmation: true,
    moneyLimits: {},
  },
  {
    key: 'countryManager',
    name: { fr: 'Responsable pays', en: 'Country manager' },
    // Everything within their country scope; team access is limited to their scope by the scope check.
    permissions: ALL_PERMISSIONS.filter((p) => !p.startsWith('settings.')),
    requiresOwnerConfirmation: true,
    moneyLimits: {},
  },
  {
    key: 'cityManager',
    name: { fr: 'Responsable ville / opérations', en: 'City / operations manager' },
    permissions: [
      ...allOf('orders'),
      ...allOf('dispatch'),
      ...allOf('riders'),
      ...allOf('drivers'),
      ...allOf('merchants'),
      ...view('rules', 'switches', 'geo', 'reports', 'support', 'operations'),
      'operations.EDIT',
      'switches.EDIT',
      'phoneNumbers.VIEW',
    ],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'dispatcher',
    name: { fr: 'Dispatcheur', en: 'Dispatcher' },
    permissions: [...view('orders', 'riders', 'drivers', 'geo'), 'dispatch.VIEW', 'dispatch.EDIT', 'phoneNumbers.VIEW'],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'supportAgent',
    name: { fr: 'Agent support', en: 'Support agent' },
    permissions: [...view('orders', 'customers', 'riders', 'merchants'), 'support.VIEW', 'support.EDIT', 'refunds.VIEW', 'refunds.EDIT'],
    requiresOwnerConfirmation: false,
    moneyLimits: { refunds: { XAF: '10000' } },
  },
  {
    key: 'supportLead',
    name: { fr: 'Responsable support', en: 'Support lead' },
    permissions: [
      ...view('orders', 'customers', 'riders', 'merchants'),
      ...allOf('support'),
      ...allOf('refunds'),
      ...allOf('credits'),
      ...allOf('reviews'),
    ],
    requiresOwnerConfirmation: false,
    moneyLimits: { refunds: { XAF: '50000' } },
  },
  {
    key: 'finance',
    name: { fr: 'Finance', en: 'Finance' },
    permissions: [...allOf('finance'), ...allOf('payouts'), ...allOf('invoices'), ...allOf('refunds'), ...view('orders', 'reports'), 'reports.EXPORT'],
    requiresOwnerConfirmation: true,
    moneyLimits: { refunds: { XAF: '1000000' } },
  },
  {
    key: 'onboardingManager',
    name: { fr: "Responsable de l'intégration", en: 'Onboarding manager' },
    permissions: [...allOf('onboarding'), ...allOf('waivers'), 'idDocuments.VIEW', ...view('riders', 'drivers')],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'merchantManager',
    name: { fr: 'Responsable marchands', en: 'Merchant manager' },
    permissions: [...allOf('merchants'), ...allOf('catalogue'), ...view('pricing', 'orders')],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'pricingManager',
    name: { fr: 'Responsable des prix', en: 'Pricing manager' },
    permissions: [...allOf('pricing'), ...view('geo', 'rules')],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'safetyOfficer',
    name: { fr: 'Responsable sécurité', en: 'Safety officer' },
    permissions: [...allOf('safety'), ...allOf('flags'), ...view('orders', 'riders', 'drivers'), 'phoneNumbers.VIEW'],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'marketing',
    name: { fr: 'Marketing', en: 'Marketing' },
    permissions: [...allOf('marketing'), 'reports.VIEW'],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
  {
    key: 'analyst',
    name: { fr: 'Analyste / Auditeur', en: 'Analyst / Auditor' },
    // Read-only, no personal data unless granted separately.
    permissions: [...ALL_PERMISSIONS.filter((p) => p.endsWith('.VIEW') && !['personalData.VIEW', 'idDocuments.VIEW', 'phoneNumbers.VIEW'].includes(p)), 'reports.EXPORT', 'audit.EXPORT'],
    requiresOwnerConfirmation: false,
    moneyLimits: {},
  },
];

export const OWNER_ROLE_KEY = 'owner';
