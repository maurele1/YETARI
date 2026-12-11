import { z } from 'zod';
import { MatrixImportBody, MatrixSaveBody, PriceChangeBody, ReasonBody, SimulateBody, ZoneCreateBody, ZoneImportBody, ZoneUpdateBody } from './admin-schemas';
import * as D from './delivery-schemas';
import * as X from './exceptions-schemas';
import * as S from './schemas';

/**
 * OpenAPI document (§16.51): the REST API's source of truth, served at
 * GET /v1/openapi.json and used to generate the typed client in
 * packages/api-client. Request and response shapes come from the zod
 * contracts the controllers parse with, so the document cannot drift from
 * what the server accepts. Routes are listed here once; a test checks that
 * every controller route is documented.
 *
 * Routes from steps 1.1–1.3 (sign-in, account, team, rules) are listed with
 * untyped bodies until their controllers move to named contracts.
 */

type Schema = z.ZodType;
type Response = Schema | { arrayOf: Schema } | 'object' | 'csv' | 'file' | 'none';

export interface Operation {
  summary: string;
  tag: string;
  /** Default: needs a bearer access token. */
  public?: true;
  /** 'binary': the raw file is the request body (photo upload, catalogue import). */
  body?: Schema | 'object' | 'binary';
  query?: z.ZodObject;
  /** Plain query parameters without a contract yet. */
  queryNames?: readonly string[];
  headers?: ReadonlyArray<{ name: string; required: boolean; description: string }>;
  response?: Response;
  /** Default 200 for GET, 201 for POST (NestJS defaults). */
  status?: number;
  errors?: Record<number, Schema>;
}

const object = 'object' as const;
const IDEMPOTENCY = [{ name: 'Idempotency-Key', required: true, description: 'Same key on every retry of one order (8–128 of A-Z a-z 0-9 _ - : .).' }];

export const ROUTES: Record<string, Operation> = {
  // ───────────── Health and public config ─────────────
  'GET /health': { summary: 'Liveness and dependency health', tag: 'platform', public: true, response: object },
  'GET /v1/config/switches': { summary: 'Module switches for an app at a place (§16.52)', tag: 'platform', public: true, queryNames: ['country', 'city', 'zone'], response: object },
  'GET /v1/openapi.json': { summary: 'This document', tag: 'platform', public: true, response: object },

  // ───────────── Sign-in and account (step 1.3) ─────────────
  'GET /v1/auth/methods': { summary: 'Sign-in methods for a phone or e-mail', tag: 'auth', public: true, queryNames: ['country'], response: object },
  'POST /v1/auth/otp/request': { summary: 'Send a one-time code', tag: 'auth', public: true, body: object, response: object },
  'POST /v1/auth/otp/verify': { summary: 'Check a one-time code and sign in', tag: 'auth', public: true, body: object, response: object },
  'POST /v1/auth/pin/sign-in': { summary: 'Sign in with a PIN on a trusted device', tag: 'auth', public: true, body: object, response: object },
  'POST /v1/auth/mfa/verify': { summary: 'Second factor for staff', tag: 'auth', public: true, body: object, response: object },
  'POST /v1/auth/refresh': { summary: 'Rotate the refresh token', tag: 'auth', public: true, body: object, response: object },
  'POST /v1/auth/logout': { summary: 'End this session', tag: 'auth', response: object },
  'POST /v1/auth/logout-all': { summary: 'End every session', tag: 'auth', response: object },
  'GET /v1/legal/current': { summary: 'Current legal texts', tag: 'auth', public: true, queryNames: ['audience'], response: object },
  'GET /v1/me': { summary: 'The signed-in person', tag: 'account', response: object },
  'PATCH /v1/me': { summary: 'Update name, language or e-mail', tag: 'account', body: object, response: object },
  'GET /v1/me/legal': { summary: 'Legal texts still to accept', tag: 'account', response: object },
  'POST /v1/me/legal/accept': { summary: 'Accept legal texts', tag: 'account', body: object, response: object },
  'GET /v1/me/sessions': { summary: 'Signed-in sessions', tag: 'account', response: object },
  'DELETE /v1/me/sessions/:id': { summary: 'End a session', tag: 'account', response: object },
  'GET /v1/me/devices': { summary: 'Trusted devices', tag: 'account', response: object },
  'DELETE /v1/me/devices/:id': { summary: 'Forget a device', tag: 'account', response: object },
  'POST /v1/me/step-up/request': { summary: 'Code for a sensitive action', tag: 'account', body: object, response: object },
  'POST /v1/me/step-up/verify': { summary: 'Confirm a sensitive action', tag: 'account', body: object, response: object },
  'PUT /v1/me/pin': { summary: 'Set or change the PIN', tag: 'account', body: object, response: object },
  'GET /v1/team-invites/:token': { summary: 'Open a staff invitation', tag: 'team', public: true, response: object },
  'POST /v1/team-invites/:token/start': { summary: 'Start accepting an invitation', tag: 'team', public: true, body: object, response: object },
  'POST /v1/team-invites/:token/verify': { summary: 'Verify the invitation code', tag: 'team', public: true, body: object, response: object },
  'POST /v1/team-invites/:token/activate': { summary: 'Activate the staff account', tag: 'team', public: true, body: object, response: object },

  // ───────────── Catalogue (§16.3, §16.15) ─────────────
  'GET /v1/catalogue/stores': { summary: 'Open stores in a city', tag: 'catalogue', public: true, query: S.StoreListQuery, response: S.StoreList },
  'GET /v1/catalogue/stores/:id': { summary: 'A store with its products', tag: 'catalogue', public: true, response: S.StoreDetail },
  'POST /v1/partner/stores/:id/status': { summary: 'Open, busy, pause or close a store', tag: 'partner', body: S.StoreStatusInput, response: S.StoreStatusResult },
  'GET /v1/partner/stores/:id/orders': { summary: 'Orders of a store', tag: 'partner', query: S.OrderListQuery, response: S.OrderList },
  'GET /v1/catalogue/categories': { summary: 'Store categories', tag: 'catalogue', public: true, response: { arrayOf: S.StoreCategoryDto } },
  'GET /v1/catalogue/stores/:id/products': { summary: 'Products of a store: search, filters, sort', tag: 'catalogue', public: true, query: S.ProductListQuery, response: S.ProductList },
  'GET /v1/catalogue/products/:id': { summary: 'A product with photos and variants', tag: 'catalogue', public: true, response: S.Product },
  'POST /v1/catalogue/products/:id/reports': { summary: 'Report a product', tag: 'catalogue', body: S.ProductReportInput, response: object },
  'GET /v1/media/files/stores/:storeId/:file': { summary: 'A stored photo (local development storage only)', tag: 'catalogue', public: true, response: 'none' },

  // ───────────── YETARI Partner: merchants, store page, staff (§16.15) ─────────────
  'GET /v1/partner/merchants': { summary: 'My merchants, stores and permissions', tag: 'partner', response: object },
  'POST /v1/partner/merchants/:id/terms': { summary: 'Accept the merchant terms (owner)', tag: 'partner', body: object, response: object, status: 200 },
  'GET /v1/partner/merchants/:id/staff': { summary: 'Staff of the stores I manage', tag: 'partner', response: object },
  'POST /v1/partner/merchants/:id/staff': { summary: 'Add a staff member with permissions per store', tag: 'partner', body: S.StaffInput, response: object },
  'PATCH /v1/partner/merchants/:id/staff/:membershipId': { summary: 'Change a staff member’s permissions', tag: 'partner', body: S.StaffUpdate, response: object },
  'DELETE /v1/partner/merchants/:id/staff/:membershipId': { summary: 'Remove a staff member (applies at once)', tag: 'partner', body: ReasonBody, response: 'none', status: 204 },
  'GET /v1/partner/stores/:id': { summary: 'My store page, including hidden products', tag: 'partner', response: S.StoreDetail },
  'PATCH /v1/partner/stores/:id': { summary: 'Edit the store page', tag: 'partner', body: S.PartnerStoreUpdate, response: S.StoreDetail },
  'PUT /v1/partner/stores/:id/hours': { summary: 'Weekly opening hours', tag: 'partner', body: S.StoreHoursInput, response: object },
  'PUT /v1/partner/stores/:id/exceptions': { summary: 'Holiday or special hours', tag: 'partner', body: S.StoreExceptionInput, response: object },
  'POST /v1/partner/stores/:id/media': { summary: 'Upload a photo (resized, metadata removed; moderated for new stores)', tag: 'partner', body: 'binary', response: S.Media },

  // ───────────── YETARI Partner: products, variants, prices, stock (§16.15) ─────────────
  'GET /v1/partner/stores/:id/products': { summary: 'Products of my store', tag: 'partner', query: S.PartnerProductQuery, response: S.PartnerProductList },
  'POST /v1/partner/stores/:id/products': { summary: 'Add a product', tag: 'partner', body: S.ProductInput, response: S.Product },
  'GET /v1/partner/stores/:id/lookup': { summary: 'Find a variant by barcode or SKU', tag: 'partner', queryNames: ['code'], response: object },
  'GET /v1/partner/stores/:id/stock-alerts': { summary: 'Open low-stock alerts', tag: 'partner', response: { arrayOf: S.StockAlertDto } },
  'GET /v1/partner/products/:id': { summary: 'A product', tag: 'partner', response: S.Product },
  'PATCH /v1/partner/products/:id': { summary: 'Edit a product', tag: 'partner', body: S.ProductUpdate, response: S.Product },
  'DELETE /v1/partner/products/:id': { summary: 'Delete a product never ordered (otherwise archive it)', tag: 'partner', response: 'none', status: 204 },
  'PUT /v1/partner/products/:id/photos': { summary: 'Set the product photos (up to 8, in order)', tag: 'partner', body: S.ProductPhotosInput, response: S.Product },
  'POST /v1/partner/products/:id/duplicate': { summary: 'Copy a product as a draft', tag: 'partner', response: S.Product },
  'POST /v1/partner/products/:id/variants': { summary: 'Add a variant', tag: 'partner', body: S.VariantInput, response: S.Product },
  'PATCH /v1/partner/variants/:id': { summary: 'Edit a variant', tag: 'partner', body: S.VariantUpdate, response: S.Product },
  'PUT /v1/partner/variants/:id/price': { summary: 'Set price and sale price', tag: 'partner', body: S.VariantPriceInput, response: S.Product },
  'GET /v1/partner/variants/:id/price-history': { summary: 'Price history', tag: 'partner', response: { arrayOf: S.PriceHistoryDto } },
  'PUT /v1/partner/variants/:id/availability': { summary: 'Mark in or out of stock (untracked variants)', tag: 'partner', body: S.AvailabilityInput, response: S.Product },
  'POST /v1/partner/variants/:id/stock': { summary: 'Receive, return, adjust or count stock', tag: 'partner', body: S.StockInput, response: S.Product },
  'GET /v1/partner/variants/:id/movements': { summary: 'Stock movements, newest first', tag: 'partner', response: { arrayOf: S.StockMovementDto } },

  // ───────────── YETARI Partner web portal: bulk tools (§16.15) ─────────────
  'GET /v1/partner/stores/:id/catalogue/export': { summary: 'Catalogue as CSV or Excel', tag: 'partner', queryNames: ['format'], response: 'file' },
  'POST /v1/partner/stores/:id/catalogue/import': { summary: 'Preview, or apply when error-free, a CSV or Excel catalogue', tag: 'partner', queryNames: ['format', 'apply', 'reason'], body: 'binary', response: object, status: 200 },
  'POST /v1/partner/stores/:id/catalogue/bulk/price': { summary: 'Change many prices at once (preview or apply)', tag: 'partner', body: S.BulkPriceInput, response: object, status: 200 },
  'POST /v1/partner/stores/:id/catalogue/bulk/stock': { summary: 'Set many stock counts at once', tag: 'partner', body: S.BulkStockInput, response: object, status: 200 },
  'POST /v1/partner/stores/:id/catalogue/bulk/status': { summary: 'Publish, hide or archive many products', tag: 'partner', body: S.BulkStatusInput, response: object, status: 200 },
  'GET /v1/partner/stores/:id/catalogue/reports': { summary: 'Sales, best sellers, stock value, low stock', tag: 'partner', queryNames: ['from', 'to'], response: object },

  // ───────────── Addresses (§12.1) ─────────────
  'POST /v1/addresses/check': { summary: 'Zone and accuracy check while placing the pin', tag: 'addresses', body: S.AddressCheckInput, response: S.AddressCheck, status: 200 },
  'GET /v1/me/addresses': { summary: 'Saved addresses', tag: 'addresses', response: { arrayOf: S.Address } },
  'POST /v1/me/addresses': { summary: 'Save an address', tag: 'addresses', body: S.AddressInput, response: S.Address },
  'PATCH /v1/me/addresses/:id': { summary: 'Edit a saved address', tag: 'addresses', body: S.AddressUpdate, response: S.Address },
  'DELETE /v1/me/addresses/:id': { summary: 'Remove a saved address', tag: 'addresses', response: 'none', status: 204 },

  // ───────────── Quotes and orders (§6, §5, §16.7) ─────────────
  'POST /v1/quotes': { summary: 'Price a cart or parcel (server-side, expires)', tag: 'orders', body: S.QuoteRequest, response: S.Quote },
  'GET /v1/quotes/:id': { summary: 'A quote', tag: 'orders', response: S.Quote },
  'POST /v1/orders': {
    summary: 'Order from a valid quote. Retries with the same key return the same order (header Idempotent-Replayed: true).',
    tag: 'orders',
    headers: IDEMPOTENCY,
    body: S.CreateOrder,
    response: S.Order,
    errors: { 409: S.QuoteConflict },
  },
  'GET /v1/orders': { summary: 'My orders, newest first', tag: 'orders', query: S.OrderListQuery, response: S.OrderList },
  'GET /v1/orders/:id': { summary: 'An order', tag: 'orders', response: S.Order },
  'GET /v1/orders/:id/events': { summary: 'Status history of an order', tag: 'orders', response: { arrayOf: S.OrderEventDto } },
  'POST /v1/orders/:id/transitions': { summary: 'One status change, as customer, merchant, rider or support', tag: 'orders', body: S.TransitionInput, response: S.Order, status: 200 },
  'POST /v1/orders/:id/age-check': { summary: 'Record the ID check at handover (§16.48)', tag: 'orders', body: S.AgeCheckInput, response: S.Order, status: 200 },
  'POST /v1/orders/:id/missing-items': { summary: 'Merchant: an item is missing, with an optional substitute (§16.15)', tag: 'orders', body: S.MissingItemInput, response: S.ChangeRequestDto },
  'POST /v1/orders/:id/change-requests/:crId/answer': { summary: 'Customer: accept the substitute, remove the item or cancel', tag: 'orders', body: S.ChangeAnswerInput, response: S.Order, status: 200 },
  // ───────────── Delivery interfaces (step 1.6) ─────────────
  'GET /v1/orders/:id/handover-code': { summary: 'Customer: my delivery or pickup code (§10.3)', tag: 'orders', response: D.HandoverCodeDto },
  'POST /v1/orders/:id/handover': { summary: 'Check the customer\'s code at the counter or the door, then finish the order (§10.3)', tag: 'orders', body: D.HandoverInput, response: D.HandoverResultDto, status: 200 },
  'GET /v1/orders/:id/tracking': { summary: 'Status history, the rider\'s position with its time, arrival and location sharing (§12.1, §16.23)', tag: 'orders', response: D.Tracking },
  'POST /v1/orders/:id/call': { summary: 'A number to call about this order: active orders only (plus grace), logged (§16.6)', tag: 'orders', body: D.CallInput, response: D.CallResult, status: 200 },
  'PUT /v1/orders/:id/live-location': { summary: 'Customer: share my live position with the rider for this delivery (§16.23)', tag: 'orders', body: D.LiveLocationInput, response: object },
  'DELETE /v1/orders/:id/live-location': { summary: 'Customer: stop sharing my position', tag: 'orders', response: object },
  'GET /v1/orders/:id/reorder': { summary: 'The cart of a past order, to quote again (§16.9)', tag: 'orders', response: D.Reorder },
  'GET /v1/orders/:id/proof-photo': { summary: 'Proof-of-delivery photo (private, §16.9)', tag: 'orders', response: 'file' },
  'GET /v1/catalogue/search': { summary: 'Search stores and items, accent-insensitive (§16.9)', tag: 'catalogue', public: true, query: D.SearchQuery, response: D.SearchResult },
  'GET /v1/parcels/options': { summary: 'Parcel contents a sender may declare, and what is prohibited (§16.44)', tag: 'orders', public: true, query: D.ParcelOptionsQuery, response: D.ParcelOptions },
  'GET /v1/me/favourites': { summary: 'My favourite stores that are open now', tag: 'account', queryNames: ['city'], response: { arrayOf: S.StoreSummary } },
  'PUT /v1/me/favourites/:storeId': { summary: 'Add a favourite store', tag: 'account', response: object },
  'DELETE /v1/me/favourites/:storeId': { summary: 'Remove a favourite store', tag: 'account', response: object },
  'PUT /v1/me/push-devices': { summary: 'Register this phone for push notifications', tag: 'account', body: D.PushDeviceInput, response: 'none', status: 204 },
  'DELETE /v1/me/push-devices/:token': { summary: 'Stop push notifications on this phone', tag: 'account', response: 'none', status: 204 },
  'GET /v1/rider/status': { summary: 'Rider: availability, position time, active job and offers', tag: 'rider', response: D.RiderStatus },
  'PUT /v1/rider/availability': { summary: 'Rider: go online or offline', tag: 'rider', body: D.RiderAvailabilityInput, response: D.RiderStatus },
  'POST /v1/rider/locations': { summary: 'Rider: positions, batched with their own time (§12.3)', tag: 'rider', body: D.RiderLocationsInput, response: object, status: 200 },
  'POST /v1/rider/offers/:id/accept': { summary: 'Rider: accept an offer (atomic, §9)', tag: 'rider', response: D.RiderJob, status: 200 },
  'POST /v1/rider/offers/:id/reject': { summary: 'Rider: reject an offer', tag: 'rider', response: 'none', status: 204 },
  'GET /v1/rider/jobs/:orderId': { summary: 'Rider: one of my jobs', tag: 'rider', response: D.RiderJob },
  'POST /v1/rider/jobs/:orderId/pickup': { summary: 'Rider: picked up at the store', tag: 'rider', body: object, response: D.RiderJob, status: 200 },
  'POST /v1/rider/jobs/:orderId/deliver': { summary: 'Rider: the customer\'s code at the door (§10.3)', tag: 'rider', body: object, response: D.HandoverResultDto, status: 200 },
  'POST /v1/rider/jobs/:orderId/fail': { summary: 'Rider: delivery not possible, with a reason', tag: 'rider', body: D.FailInput, response: D.RiderJob, status: 200 },
  'POST /v1/rider/jobs/:orderId/cash-collected': { summary: 'Rider: cash collected (only if cash on delivery is on, §7.9)', tag: 'rider', response: D.RiderJob, status: 200 },
  'POST /v1/rider/jobs/:orderId/proof-photo': { summary: 'Rider: proof-of-delivery photo (raw image body)', tag: 'rider', body: 'binary', response: D.RiderJob, status: 200 },
  'GET /v1/admin/live-orders': { summary: 'Live orders of a city with store, rider and pending offer', tag: 'admin', query: D.AdminOrderQuery, response: D.AdminOrderList },
  'GET /v1/admin/riders': { summary: 'Riders of a city with availability and last position time', tag: 'admin', queryNames: ['city'], response: { arrayOf: D.AdminRider } },
  'POST /v1/admin/orders/:id/dispatch': { summary: 'Offer an order to a rider by hand, with a reason (§9)', tag: 'admin', body: D.DispatchInput, response: D.AdminOrderRow },
  'POST /v1/admin/orders/:id/release': { summary: 'Take an order back from a rider before pickup, with a reason', tag: 'admin', body: D.ReleaseInput, response: S.Order, status: 200 },
  'GET /v1/admin/orders/:id/offers': { summary: 'Every offer of an order with the dispatcher\'s reasoning (§16.18)', tag: 'admin', response: { arrayOf: D.AdminOffer } },
  'PUT /v1/admin/riders/:id/approval': { summary: 'Approve, suspend, deactivate or reject a rider, with a reason (§16.5)', tag: 'admin', body: D.RiderApprovalInput, response: object },
  'PUT /v1/admin/riders/:id/vehicle': { summary: 'Set a rider\'s vehicle and equipment, with a reason (§16.28)', tag: 'admin', body: D.RiderVehicleInput, response: D.RiderVehicle },
  // ───────────── Cancellations, refunds and exceptions (step 1.7b) ─────────────
  'GET /v1/orders/:id/cancellation': { summary: 'Customer: what cancelling now would cost, before confirming (§16.26)', tag: 'orders', response: X.CancellationPreview },
  'POST /v1/orders/:id/no-rider': { summary: 'Customer: no rider found, keep waiting or cancel for free (§16.27)', tag: 'orders', body: X.NoRiderChoiceInput, response: S.Order, status: 200 },
  'POST /v1/orders/:id/return-received': { summary: 'Merchant: goods of a failed delivery are back in the store (§16.27)', tag: 'orders', response: object, status: 200 },
  'POST /v1/rider/jobs/:orderId/issues': { summary: 'Rider: report an unreachable recipient, a wrong address or an incident (§16.27)', tag: 'rider', body: X.RiderIssueInput, response: object, status: 200 },
  'GET /v1/admin/exceptions/catalogue': { summary: 'The exception catalogue: owners, timers, automatic actions (§16.27)', tag: 'admin', response: { arrayOf: X.ExceptionDefinitionDto } },
  'GET /v1/admin/issues': { summary: 'Open (or all) exceptions of a city, oldest owner first (§16.27)', tag: 'admin', query: X.IssueQuery, response: { arrayOf: X.IssueDto } },
  'POST /v1/admin/issues/:id/resolve': { summary: 'Close an exception with what was done', tag: 'admin', body: X.ResolveIssueInput, response: X.IssueDto, status: 200 },
  'POST /v1/admin/orders/:id/handover-code/reissue': { summary: 'Send the customer a fresh code after too many wrong ones (§10.3)', tag: 'admin', body: X.ReissueCodeInput, response: object, status: 200 },
  'GET /v1/admin/orders/:id/money': { summary: 'An order\'s cancellation, refunds and ledger journals (§8.1, §7.5)', tag: 'admin', response: X.OrderMoney },

  // ───────────── Admin: catalogue ─────────────
  'GET /v1/admin/merchants': { summary: 'Merchants', tag: 'admin-catalogue', queryNames: ['country'], response: object },
  'POST /v1/admin/merchants': { summary: 'Create a merchant', tag: 'admin-catalogue', body: S.MerchantInput, response: object },
  'PATCH /v1/admin/merchants/:id/status': { summary: 'Approve or suspend a merchant', tag: 'admin-catalogue', body: S.MerchantStatusInput, response: object },
  'POST /v1/admin/merchants/:id/stores': { summary: 'Create a store', tag: 'admin-catalogue', body: S.StoreInput, response: object },
  'GET /v1/admin/stores/:id': { summary: 'A store, including hidden products', tag: 'admin-catalogue', response: S.StoreDetail },
  'PATCH /v1/admin/stores/:id': { summary: 'Edit a store', tag: 'admin-catalogue', body: S.StoreUpdate, response: object },
  'PUT /v1/admin/stores/:id/hours': { summary: 'Weekly opening hours', tag: 'admin-catalogue', body: S.StoreHoursInput, response: object },
  'PUT /v1/admin/stores/:id/exceptions': { summary: 'Holiday or special hours', tag: 'admin-catalogue', body: S.StoreExceptionInput, response: object },
  'DELETE /v1/admin/stores/:id/exceptions/:date': { summary: 'Remove a holiday', tag: 'admin-catalogue', body: ReasonBody, response: object },
  'POST /v1/admin/stores/:id/status': { summary: 'Store status', tag: 'admin-catalogue', body: S.StoreStatusInput, response: S.StoreStatusResult },
  'POST /v1/admin/stores/:id/products': { summary: 'Add a product', tag: 'admin-catalogue', body: S.ProductInput, response: S.Product },
  'PATCH /v1/admin/products/:id': { summary: 'Edit a product', tag: 'admin-catalogue', body: S.ProductUpdate, response: S.Product },
  'POST /v1/admin/stores/:id/verify': { summary: 'Give or remove the Verified badge', tag: 'admin-catalogue', body: object, response: object, status: 200 },
  'GET /v1/admin/catalogue/categories': { summary: 'Store categories, including inactive', tag: 'admin-catalogue', response: { arrayOf: S.StoreCategoryDto } },
  'PUT /v1/admin/catalogue/categories/:key': { summary: 'Create or edit a store category', tag: 'admin-catalogue', body: object, response: S.StoreCategoryDto, status: 200 },
  'GET /v1/admin/catalogue/moderation': { summary: 'Restricted products waiting for approval', tag: 'admin-catalogue', response: object },
  'POST /v1/admin/catalogue/products/:id/moderation': { summary: 'Approve or reject a restricted product', tag: 'admin-catalogue', body: S.ModerationDecisionInput, response: object, status: 200 },
  'POST /v1/admin/catalogue/products/:id/publish': { summary: 'Unpublish or republish a product', tag: 'admin-catalogue', body: S.PublishInput, response: object, status: 200 },
  'GET /v1/admin/catalogue/reports': { summary: 'Open product reports', tag: 'admin-catalogue', response: object },
  'POST /v1/admin/catalogue/reports/:id': { summary: 'Close or act on a product report', tag: 'admin-catalogue', body: S.ReportDecisionInput, response: object, status: 200 },
  'GET /v1/admin/media/pending': { summary: 'Photos waiting for moderation', tag: 'admin-catalogue', queryNames: ['country'], response: object },
  'POST /v1/admin/media/:id/decision': { summary: 'Approve or reject a photo', tag: 'admin-catalogue', body: S.MediaDecisionInput, response: S.Media, status: 200 },

  // ───────────── Admin: orders ─────────────
  'GET /v1/admin/orders': { summary: 'Latest orders in a city', tag: 'admin-orders', queryNames: ['city'], response: { arrayOf: S.Order } },
  'GET /v1/admin/orders/:id': { summary: 'An order with its events and pricing provenance', tag: 'admin-orders', response: object },

  // ───────────── Admin: Pricing center (§16.38) and matrix (§16.16) ─────────────
  'GET /v1/admin/pricing/registry': { summary: 'Price types, groups and modes', tag: 'admin-pricing', response: object },
  'GET /v1/admin/pricing/types/:key': { summary: 'A price type at a place: value in force, history, audit', tag: 'admin-pricing', queryNames: ['level', 'scopeId', 'service', 'at'], response: object },
  'POST /v1/admin/pricing/types/:key/changes': { summary: 'Propose a new version', tag: 'admin-pricing', body: PriceChangeBody, response: object },
  'GET /v1/admin/pricing/pending': { summary: 'Changes waiting for a second approver', tag: 'admin-pricing', response: object },
  'POST /v1/admin/pricing/changes/:id/approve': { summary: 'Approve (another person)', tag: 'admin-pricing', body: ReasonBody, response: object },
  'POST /v1/admin/pricing/changes/:id/reject': { summary: 'Reject', tag: 'admin-pricing', body: ReasonBody, response: object },
  'POST /v1/admin/pricing/changes/:id/rollback': { summary: 'Restore an earlier version', tag: 'admin-pricing', body: ReasonBody, response: object },
  'POST /v1/admin/pricing/simulate': { summary: 'Example quotes before and after a change', tag: 'admin-pricing', body: SimulateBody, response: object },
  'GET /v1/admin/pricing/matrix/:cityId/:service': { summary: 'Neighbourhood price grid', tag: 'admin-pricing', response: object },
  'PUT /v1/admin/pricing/matrix/:cityId/:service': { summary: 'Save a new grid version', tag: 'admin-pricing', body: MatrixSaveBody, response: object, status: 200 },
  'GET /v1/admin/pricing/matrix/:cityId/:service/export': { summary: 'Grid as CSV', tag: 'admin-pricing', response: 'csv' },
  'POST /v1/admin/pricing/matrix/:cityId/:service/import/preview': { summary: 'Check a CSV without saving', tag: 'admin-pricing', body: MatrixImportBody, response: object },
  'POST /v1/admin/pricing/matrix/:cityId/:service/import': { summary: 'Import a CSV when it has no errors', tag: 'admin-pricing', body: MatrixImportBody, response: object },
  'POST /v1/admin/pricing/matrix-versions/:id/approve': { summary: 'Approve a grid version', tag: 'admin-pricing', body: ReasonBody, response: object },
  'POST /v1/admin/pricing/matrix-versions/:id/reject': { summary: 'Reject a grid version', tag: 'admin-pricing', body: ReasonBody, response: object },
  'POST /v1/admin/pricing/matrix-versions/:id/rollback': { summary: 'Restore a grid version', tag: 'admin-pricing', body: ReasonBody, response: object },

  // ───────────── Admin: map tools (§16.22) ─────────────
  'GET /v1/admin/geo/countries': { summary: 'Countries and cities', tag: 'admin-geo', response: object },
  'GET /v1/admin/geo/cities/:id/zones': { summary: 'Zones of a city', tag: 'admin-geo', response: object },
  'POST /v1/admin/geo/cities/:id/zones': { summary: 'Draw a zone', tag: 'admin-geo', body: ZoneCreateBody, response: object },
  'PATCH /v1/admin/geo/zones/:id': { summary: 'Edit a zone', tag: 'admin-geo', body: ZoneUpdateBody, response: object },
  'DELETE /v1/admin/geo/zones/:id': { summary: 'Archive a zone', tag: 'admin-geo', body: ReasonBody, response: object },
  'GET /v1/admin/geo/cities/:id/zones/geojson': { summary: 'Zones as GeoJSON', tag: 'admin-geo', response: object },
  'POST /v1/admin/geo/cities/:id/zones/geojson': { summary: 'Import zones from GeoJSON (all or nothing)', tag: 'admin-geo', body: ZoneImportBody, response: object },

  // ───────────── Admin: Rules center, modules, legal, team (steps 1.2–1.3) ─────────────
  'GET /v1/admin/rules/registry': { summary: 'Rule definitions', tag: 'admin-rules', response: object },
  'GET /v1/admin/rules/resolved': { summary: 'Rules in force at a place', tag: 'admin-rules', queryNames: ['country', 'city', 'zone', 'at'], response: object },
  'GET /v1/admin/rules/pending': { summary: 'Rule changes waiting for approval', tag: 'admin-rules', response: object },
  'GET /v1/admin/rules/:key': { summary: 'A rule: value, history, audit', tag: 'admin-rules', queryNames: ['country', 'city', 'zone', 'at'], response: object },
  'POST /v1/admin/rules/:key/changes': { summary: 'Propose a rule change', tag: 'admin-rules', body: object, response: object },
  'POST /v1/admin/rules/changes/:id/approve': { summary: 'Approve a rule change', tag: 'admin-rules', body: object, response: object },
  'POST /v1/admin/rules/changes/:id/reject': { summary: 'Reject a rule change', tag: 'admin-rules', body: object, response: object },
  'POST /v1/admin/rules/changes/:id/rollback': { summary: 'Restore a rule version', tag: 'admin-rules', body: object, response: object },
  'GET /v1/admin/modules': { summary: 'Module switches at a place', tag: 'admin-rules', queryNames: ['country', 'city', 'zone', 'at'], response: object },
  'POST /v1/admin/modules/:id': { summary: 'Switch a module on or off', tag: 'admin-rules', body: object, response: object },
  'POST /v1/admin/legal': { summary: 'Publish a legal text version', tag: 'admin-team', body: object, response: object },
  'GET /v1/admin/team/permissions': { summary: 'Permission catalogue', tag: 'admin-team', response: object },
  'GET /v1/admin/team/roles': { summary: 'Staff positions', tag: 'admin-team', response: object },
  'POST /v1/admin/team/roles': { summary: 'Create a position', tag: 'admin-team', body: object, response: object },
  'PUT /v1/admin/team/roles/:id': { summary: 'Edit a position', tag: 'admin-team', body: object, response: object },
  'GET /v1/admin/team/members': { summary: 'Team members', tag: 'admin-team', response: object },
  'GET /v1/admin/team/members/:userId': { summary: 'A team member', tag: 'admin-team', response: object },
  'PUT /v1/admin/team/members/:userId/access': { summary: 'Change access', tag: 'admin-team', body: object, response: object },
  'POST /v1/admin/team/members/:userId/:action': { summary: 'Suspend, reactivate or remove', tag: 'admin-team', body: object, response: object },
  'GET /v1/admin/team/invites': { summary: 'Invitations', tag: 'admin-team', response: object },
  'POST /v1/admin/team/invites': { summary: 'Invite someone', tag: 'admin-team', body: object, response: object },
  'POST /v1/admin/team/invites/:id/confirm': { summary: 'Confirm an Owner invitation', tag: 'admin-team', body: object, response: object },
  'POST /v1/admin/team/invites/:id/revoke': { summary: 'Revoke an invitation', tag: 'admin-team', body: object, response: object },
  'GET /v1/admin/team/access-changes': { summary: 'Access changes waiting for approval', tag: 'admin-team', response: object },
  'POST /v1/admin/team/access-changes/:id/:decision': { summary: 'Approve or reject an access change', tag: 'admin-team', body: object, response: object },
  'GET /v1/admin/team/access-review': { summary: 'Access review list', tag: 'admin-team', response: object },
};

/** Development-only routes, never in the document. */
export const UNDOCUMENTED_PREFIXES = ['/v1/dev/'] as const;

function idOf(schema: Schema): string {
  const id = z.globalRegistry.get(schema)?.id;
  if (!id) throw new Error('OpenAPI: request/response schemas need .meta({ id })');
  return id;
}
const ref = (schema: Schema) => ({ $ref: `#/components/schemas/${idOf(schema)}` });

function content(r: Response | Schema | 'object' | 'binary') {
  if (r === 'none') return undefined;
  if (r === 'csv') return { 'text/csv': { schema: { type: 'string' } } };
  if (r === 'binary') return { 'application/octet-stream': { schema: { type: 'string', contentMediaType: 'application/octet-stream' } } };
  if (r === 'file') return { 'text/csv': { schema: { type: 'string' } }, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', contentMediaType: 'application/octet-stream' } } };
  if (r === 'object') return { 'application/json': { schema: { type: 'object', additionalProperties: true } } };
  if ('arrayOf' in r) return { 'application/json': { schema: { type: 'array', items: ref(r.arrayOf) } } };
  return { 'application/json': { schema: ref(r) } };
}

function clean(schema: Record<string, unknown>) {
  const rest = { ...schema };
  delete rest.$schema;
  delete rest.$id;
  return rest;
}

function refsIn(node: unknown, into: Set<string>) {
  if (Array.isArray(node)) for (const n of node) refsIn(n, into);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') into.add(v.replace('#/components/schemas/', ''));
      else refsIn(v, into);
    }
  }
}

/** Ids reachable from the given roots. */
function closure(roots: Iterable<string>, schemas: Record<string, unknown>) {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const refs = new Set<string>();
    refsIn(schemas[id], refs);
    queue.push(...refs);
  }
  return seen;
}

function components() {
  // Request bodies are described as the client sends them (fields with a default are optional);
  // responses as the server returns them. A schema used on both sides must look the same on both.
  const opts = { uri: (id: string) => `#/components/schemas/${id}`, unrepresentable: 'any' as const };
  const input = z.toJSONSchema(z.globalRegistry, { ...opts, io: 'input' }).schemas as Record<string, Record<string, unknown>>;
  const output = z.toJSONSchema(z.globalRegistry, { ...opts, io: 'output' }).schemas as Record<string, Record<string, unknown>>;
  const requestRoots = new Set<string>();
  const responseRoots = new Set<string>(['Error']);
  for (const op of Object.values(ROUTES)) {
    if (op.body && op.body !== 'object' && op.body !== 'binary') requestRoots.add(idOf(op.body));
    const r = op.response;
    if (r && typeof r === 'object') responseRoots.add(idOf('arrayOf' in r ? r.arrayOf : r));
    for (const e of Object.values(op.errors ?? {})) responseRoots.add(idOf(e));
  }
  const request = closure(requestRoots, input);
  const response = closure(responseRoots, output);
  const out: Record<string, unknown> = {};
  for (const id of [...new Set([...request, ...response])].sort()) {
    if (request.has(id) && response.has(id) && JSON.stringify(input[id]) !== JSON.stringify(output[id], (k, v: unknown) => (k === 'additionalProperties' && v === false ? undefined : v))) {
      throw new Error(`OpenAPI: ${id} differs between request and response; give each side its own schema`);
    }
    out[id] = clean((request.has(id) ? input[id] : output[id]) as Record<string, unknown>);
  }
  return out;
}

function parameters(path: string, op: Operation) {
  const params: Array<Record<string, unknown>> = [];
  for (const m of path.matchAll(/:(\w+)/g)) params.push({ name: m[1], in: 'path', required: true, schema: { type: 'string' } });
  if (op.query) {
    for (const [name, field] of Object.entries(op.query.shape)) {
      const f = field as Schema;
      params.push({ name, in: 'query', required: !f.safeParse(undefined).success, schema: clean(z.toJSONSchema(f, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>) });
    }
  }
  for (const name of op.queryNames ?? []) params.push({ name, in: 'query', required: false, schema: { type: 'string' } });
  for (const h of op.headers ?? []) params.push({ name: h.name, in: 'header', required: h.required, description: h.description, schema: { type: 'string' } });
  return params;
}

export function buildOpenApi(version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [route, op] of Object.entries(ROUTES)) {
    const [method, path] = route.split(' ') as [string, string];
    const oapiPath = path.replace(/:(\w+)/g, '{$1}');
    const status = op.status ?? (method === 'POST' ? 201 : 200);
    const responses: Record<string, unknown> = {
      [status]: { description: 'OK', ...(op.response && content(op.response) ? { content: content(op.response) } : {}) },
      default: { description: 'Error with a stable code (translated with errors.<code>)', content: content(S.ErrorBody) },
    };
    for (const [code, schema] of Object.entries(op.errors ?? {})) responses[code] = { description: 'Error', content: content(schema) };
    const params = parameters(path, op);
    paths[oapiPath] = {
      ...paths[oapiPath],
      [method.toLowerCase()]: {
        operationId: operationId(method, path),
        summary: op.summary,
        tags: [op.tag],
        ...(op.public ? { security: [] } : {}),
        ...(params.length ? { parameters: params } : {}),
        ...(op.body ? { requestBody: { required: true, content: content(op.body) } } : {}),
        responses,
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Yetari API', version, description: 'Money is integer minor units as strings plus an ISO 4217 currency. Errors carry a stable `code`.' },
    servers: [{ url: '/' }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, schemas: components() },
    paths,
  };
}

function operationId(method: string, path: string) {
  const words = path
    .replace(/^\/v1\//, '/')
    .split(/[/.-]/)
    .filter(Boolean)
    .map((w) => (w.startsWith(':') ? `By${cap(w.slice(1))}` : cap(w)));
  return method.toLowerCase() + words.join('');
}
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
