/**
 * PLACEHOLDER legal texts (§16.13). They exist so that acceptance can be
 * recorded and versioned from day one. They are NOT legal advice: the real
 * texts must be written or confirmed by a lawyer under Cameroon's personal
 * data protection law, then published as a new version from the admin.
 */
const NOTE_FR = 'BROUILLON — texte provisoire à remplacer par la version rédigée ou validée par un avocat avant le lancement public.';
const NOTE_EN = 'DRAFT — placeholder text to be replaced by the version written or approved by a lawyer before public launch.';

export const LEGAL_DRAFTS = [
  {
    kind: 'TERMS' as const,
    version: '2026-12-draft-1',
    titleFr: "Conditions générales d'utilisation (brouillon)",
    titleEn: 'Terms of Service (draft)',
    bodyFr: `${NOTE_FR}\n\nYetari met en relation des clients, des marchands et des livreurs. Les prix affichés avant confirmation sont ceux que vous payez. Les livraisons sont payées en ligne ; l'espèce n'est acceptée que lorsque vous allez chez le partenaire.`,
    bodyEn: `${NOTE_EN}\n\nYetari connects customers, merchants and delivery riders. The price shown before you confirm is the price you pay. Deliveries are paid online; cash is accepted only when you go to the partner.`,
  },
  {
    kind: 'PRIVACY' as const,
    version: '2026-12-draft-1',
    titleFr: 'Politique de confidentialité (brouillon)',
    titleEn: 'Privacy Policy (draft)',
    bodyFr: `${NOTE_FR}\n\nNous utilisons votre numéro de téléphone pour vous connecter, votre position pour les livraisons et vos commandes pour le service et la comptabilité. Vous pouvez télécharger vos données ou supprimer votre compte dans Paramètres.`,
    bodyEn: `${NOTE_EN}\n\nWe use your phone number to sign you in, your location for deliveries and your orders for the service and accounting. You can download your data or delete your account in Settings.`,
  },
  {
    kind: 'STAFF_CONFIDENTIALITY' as const,
    version: '2026-12-draft-1',
    titleFr: "Engagement de confidentialité de l'équipe (brouillon)",
    titleEn: 'Staff confidentiality commitment (draft)',
    bodyFr: `${NOTE_FR}\n\nJ'accède aux données des clients et partenaires uniquement pour mon travail, je ne les copie ni ne les partage, et toutes mes actions sont enregistrées dans le journal d'audit.`,
    bodyEn: `${NOTE_EN}\n\nI access customer and partner data only for my work, I do not copy or share it, and all my actions are recorded in the audit log.`,
  },
  {
    kind: 'MERCHANT_TERMS' as const,
    version: '2026-12-draft-1',
    titleFr: 'Conditions marchands (brouillon)',
    titleEn: 'Merchant terms (draft)',
    bodyFr: `${NOTE_FR}\n\nLe marchand vend sous sa responsabilité des produits conformes à la loi, avec des descriptions, photos, prix et stocks exacts. Les articles interdits sont refusés ; les articles réglementés sont vérifiés par Yetari avant publication. La commission et les frais sont ceux du centre des prix au moment de la commande.`,
    bodyEn: `${NOTE_EN}\n\nThe merchant sells, under its own responsibility, lawful products with accurate descriptions, photos, prices and stock. Prohibited items are refused; restricted items are checked by Yetari before publication. Commission and fees are those of the Pricing center at the time of the order.`,
  },
];
