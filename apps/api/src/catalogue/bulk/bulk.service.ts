import { Injectable } from '@nestjs/common';
import { BPS_DENOMINATOR, roundHalfUp } from '@yetari/money';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import { AppError, badRequest, notFound } from '../../common/errors';
import type { BulkPriceInput, BulkStatusInput, BulkStockInput } from '../../contracts/schemas';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { Actor } from '../../rules/rules.service';
import { ProductsService } from '../products.service';
import { StockService } from '../stock.service';
import { MAX_OPTION_TYPES, optionsKey, optionsMatch, type OptionType } from '../variants';
import { parseCsv, safeCell, toCsv } from './csv';

type Tx = Prisma.TransactionClient;

/** Columns of the catalogue file (export and import). One row per variant. */
export const COLUMNS = [
  'product_key',
  'name_fr',
  'name_en',
  'description_fr',
  'description_en',
  'category',
  'brand',
  'status',
  'size_class',
  'item_class',
  'option_types',
  'options',
  'sku',
  'barcode',
  'price',
  'sale_price',
  'sale_start',
  'sale_end',
  'track_inventory',
  'stock',
  'low_stock_threshold',
  'in_stock',
] as const;
type Column = (typeof COLUMNS)[number];
type Row = Partial<Record<Column, string>> & { line: number };

export const MAX_IMPORT_ROWS = 5000; // not-a-rule: one file per request
const MAX_IMPORT_BYTES = 10_000_000; // not-a-rule: upload size for a catalogue file
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'];
const SIZES = ['SMALL', 'MEDIUM', 'LARGE', 'BULKY'];
const YES = ['yes', 'oui', 'true', '1', 'y', 'o'];
const NO = ['no', 'non', 'false', '0', 'n', ''];

export interface ImportIssue {
  line: number;
  field: string;
  code: string;
}

interface PlannedVariant {
  line: number;
  existingId: string | null;
  sku: string | null;
  barcode: string | null;
  options: Record<string, string>;
  priceMinor: string;
  salePriceMinor: string | null;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  trackInventory: boolean;
  stock: number | null;
  lowStockThreshold: number | null;
  inStock: boolean;
}

interface PlannedProduct {
  line: number;
  existingId: string | null;
  fields: {
    nameFr: string;
    nameEn: string;
    descriptionFr: string | null;
    descriptionEn: string | null;
    category: string | null;
    brand: string | null;
    status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
    sizeClass: 'SMALL' | 'MEDIUM' | 'LARGE' | 'BULKY';
    itemClass: string | null;
  };
  optionTypes: OptionType[];
  variants: PlannedVariant[];
}

export interface ImportPreview {
  rows: number;
  productsCreated: number;
  productsUpdated: number;
  variantsCreated: number;
  variantsUpdated: number;
  priceChanges: number;
  stockChanges: number;
  errors: ImportIssue[];
}

/** "size:Taille:Size|colour:Couleur:Colour" */
function parseOptionTypes(v: string): OptionType[] | null {
  if (!v.trim()) return [];
  const out: OptionType[] = [];
  for (const part of v.split('|')) {
    const [key, nameFr, nameEn] = part.split(':').map((x) => x.trim());
    if (!key || !/^[a-z][a-z0-9_]{0,29}$/.test(key) || !nameFr || !nameEn) return null;
    out.push({ key, nameFr, nameEn });
  }
  return out;
}
const formatOptionTypes = (t: OptionType[]) => t.map((x) => `${x.key}:${x.nameFr}:${x.nameEn}`).join('|');

/** "size=M|colour=Rouge" */
function parseOptions(v: string): Record<string, string> | null {
  if (!v.trim()) return {};
  const out: Record<string, string> = {};
  for (const part of v.split('|')) {
    const i = part.indexOf('=');
    if (i <= 0) return null;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

const isInt = (v: string) => /^\d+$/.test(v.trim());
const bool = (v: string | undefined): boolean | null => {
  const s = (v ?? '').trim().toLowerCase();
  return YES.includes(s) ? true : NO.includes(s) ? false : null;
};
const isoOrNull = (v: string | undefined): string | null | false => {
  const s = (v ?? '').trim();
  if (!s) return null;
  const d = new Date(s.length === 10 ? `${s}T00:00:00Z` : s); // not-a-rule: length of a YYYY-MM-DD date
  return Number.isNaN(d.getTime()) ? false : d.toISOString();
};

/**
 * Bulk tools of the web portal (§16.15): CSV/Excel export and import of
 * products, variants, prices and stock with a preview of errors before
 * anything changes; bulk price, stock and status changes. An import never
 * deletes; it applies in one transaction or not at all.
 */
@Injectable()
export class BulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly products: ProductsService,
    private readonly stock: StockService,
  ) {}

  // ───────────── Export ─────────────

  async exportRows(storeId: string): Promise<string[][]> {
    const products = await this.prisma.product.findMany({
      where: { storeId },
      orderBy: [{ position: 'asc' }, { nameFr: 'asc' }],
      include: { variants: { where: { archivedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
    });
    const rows: string[][] = [[...COLUMNS]];
    const text = (v: string | null | undefined) => safeCell(v ?? '');
    for (const p of products) {
      const types = p.optionTypes as unknown as OptionType[];
      for (const v of p.variants) {
        const opts = v.options as Record<string, string>;
        rows.push([
          p.id,
          text(p.nameFr),
          text(p.nameEn),
          text(p.descriptionFr),
          text(p.descriptionEn),
          text(p.category),
          text(p.brand),
          p.status,
          p.sizeClass,
          p.itemClass ?? '',
          text(formatOptionTypes(types)),
          text(types.map((t) => `${t.key}=${opts[t.key] ?? ''}`).join('|')),
          text(v.sku),
          v.barcode ?? '',
          v.priceMinor.toString(),
          v.salePriceMinor?.toString() ?? '',
          v.saleStartsAt?.toISOString() ?? '',
          v.saleEndsAt?.toISOString() ?? '',
          v.trackInventory ? 'yes' : 'no',
          v.trackInventory ? String(v.stockQuantity) : '',
          v.lowStockThreshold === null ? '' : String(v.lowStockThreshold),
          v.inStock ? 'yes' : 'no',
        ]);
      }
    }
    return rows;
  }

  async exportCsv(storeId: string): Promise<string> {
    return toCsv(await this.exportRows(storeId));
  }

  async exportXlsx(storeId: string): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('catalogue');
    for (const r of await this.exportRows(storeId)) ws.addRow(r);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── Import ─────────────

  async readFile(body: Buffer, format: 'csv' | 'xlsx'): Promise<string[][]> {
    if (body.length === 0) throw badRequest('IMPORT_FILE_INVALID');
    if (body.length > MAX_IMPORT_BYTES) throw badRequest('IMPORT_FILE_TOO_LARGE', { maxBytes: MAX_IMPORT_BYTES });
    if (format === 'csv') return parseCsv(body.toString('utf8'));
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(body as unknown as ArrayBuffer);
    } catch {
      throw badRequest('IMPORT_FILE_INVALID');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw badRequest('IMPORT_FILE_INVALID');
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      for (let c = 1; c <= COLUMNS.length; c++) {
        const cell = row.getCell(c).value;
        values.push(cell === null || cell === undefined ? '' : cell instanceof Date ? cell.toISOString() : typeof cell === 'object' && 'text' in cell ? String((cell as { text: unknown }).text) : String(cell));
      }
      rows.push(values);
    });
    return rows;
  }

  private toRows(table: string[][]): { rows: Row[]; errors: ImportIssue[] } {
    const [header, ...data] = table;
    if (!header) throw badRequest('IMPORT_FILE_INVALID');
    const names = header.map((h) => h.trim().toLowerCase());
    const missing = ['product_key', 'name_fr', 'name_en', 'price'].filter((c) => !names.includes(c));
    if (missing.length) throw badRequest('IMPORT_COLUMNS_MISSING', { columns: missing });
    if (data.length > MAX_IMPORT_ROWS) throw badRequest('IMPORT_TOO_MANY_ROWS', { max: MAX_IMPORT_ROWS });
    const rows = data.map((cells, i) => {
      const r: Row = { line: i + 2 }; // not-a-rule: spreadsheet line number (header is line 1)
      names.forEach((n, j) => {
        if ((COLUMNS as readonly string[]).includes(n)) r[n as Column] = (cells[j] ?? '').trim().replace(/^'(?=[=+\-@])/, '');
      });
      return r;
    });
    return { rows, errors: [] };
  }

  /** Validates the whole file and builds the plan; nothing is written. */
  private async plan(storeId: string, table: string[][]): Promise<{ products: PlannedProduct[]; errors: ImportIssue[]; rows: number }> {
    const store = await this.prisma.store.findUnique({ where: { id: storeId }, select: { id: true, merchant: { select: { countryCode: true, type: true } } } });
    if (!store) throw notFound('STORE_NOT_FOUND');
    const { rows } = this.toRows(table);
    const errors: ImportIssue[] = [];
    const err = (line: number, field: string, code: string) => errors.push({ line, field, code });
    const existing = await this.prisma.product.findMany({ where: { storeId }, include: { variants: true } });
    const byId = new Map(existing.map((p) => [p.id, p]));
    const skuOwner = new Map<string, string>(); // sku -> variant id, across the store
    for (const p of existing) for (const v of p.variants) skuOwner.set(v.sku, v.id);
    const barcodeOwner = new Map<string, string>();
    for (const p of existing) for (const v of p.variants) if (v.barcode && !v.archivedAt) barcodeOwner.set(v.barcode, v.id);
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const key = r.product_key ?? '';
      if (!key) {
        err(r.line, 'product_key', 'REQUIRED');
        continue;
      }
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const seenSku = new Map<string, number>();
    const seenBarcode = new Map<string, number>();
    const plans: PlannedProduct[] = [];
    for (const [key, group] of groups) {
      const first = group[0] as Row;
      const current = UUID.test(key) ? byId.get(key) : undefined;
      if (UUID.test(key) && !current) {
        err(first.line, 'product_key', 'PRODUCT_NOT_FOUND');
        continue;
      }
      const status = (first.status || current?.status || 'DRAFT').toUpperCase();
      const size = (first.size_class || current?.sizeClass || 'SMALL').toUpperCase();
      if (!STATUSES.includes(status)) err(first.line, 'status', 'INVALID');
      if (!SIZES.includes(size)) err(first.line, 'size_class', 'INVALID');
      if (!first.name_fr) err(first.line, 'name_fr', 'REQUIRED');
      if (!first.name_en) err(first.line, 'name_en', 'REQUIRED');
      const itemClass = first.item_class?.trim() || null;
      try {
        await this.products.classRules(store.merchant.countryCode, itemClass);
      } catch (e) {
        err(first.line, 'item_class', e instanceof AppError ? e.code : 'INVALID');
      }
      let types = parseOptionTypes(first.option_types ?? '');
      if (types === null || types.length > MAX_OPTION_TYPES || (types && new Set(types.map((t) => t.key)).size !== types.length)) {
        err(first.line, 'option_types', 'INVALID');
        types = [];
      }
      if (current) {
        const cur = current.optionTypes as unknown as OptionType[];
        if (first.option_types !== undefined && first.option_types !== '' && formatOptionTypes(types) !== formatOptionTypes(cur)) err(first.line, 'option_types', 'CANNOT_CHANGE');
        types = cur;
      }
      if (types.length === 0 && group.length > 1) err(first.line, 'options', 'VARIANT_OPTIONS_INVALID');
      const variants: PlannedVariant[] = [];
      const keys = new Set<string>();
      for (const r of group) {
        const opts = parseOptions(r.options ?? '');
        if (opts === null || (types.length === 0 ? Object.keys(opts).length > 0 : !optionsMatch(types, opts))) err(r.line, 'options', 'VARIANT_OPTIONS_INVALID');
        const okey = optionsKey(opts ?? {});
        if (keys.has(okey)) err(r.line, 'options', 'VARIANT_EXISTS');
        keys.add(okey);
        const sku = r.sku || null;
        if (sku && !/^[A-Za-z0-9._\-/]{1,64}$/.test(sku)) err(r.line, 'sku', 'INVALID');
        let match = current?.variants.find((v) => (sku && v.sku === sku) || v.optionsKey === okey) ?? null;
        if (sku && skuOwner.has(sku) && skuOwner.get(sku) !== match?.id) err(r.line, 'sku', 'SKU_TAKEN');
        if (sku) {
          if (seenSku.has(sku)) err(r.line, 'sku', 'SKU_TAKEN');
          seenSku.set(sku, r.line);
        }
        const barcode = r.barcode || null;
        if (barcode && !/^[A-Za-z0-9-]{4,64}$/.test(barcode)) err(r.line, 'barcode', 'INVALID');
        if (barcode && barcodeOwner.has(barcode) && barcodeOwner.get(barcode) !== match?.id) err(r.line, 'barcode', 'BARCODE_TAKEN');
        if (barcode) {
          if (seenBarcode.has(barcode)) err(r.line, 'barcode', 'BARCODE_TAKEN');
          seenBarcode.set(barcode, r.line);
        }
        if (!r.price || !isInt(r.price)) err(r.line, 'price', 'PRICE_INVALID');
        const sale = r.sale_price || null;
        if (sale && !isInt(sale)) err(r.line, 'sale_price', 'PRICE_INVALID');
        const starts = isoOrNull(r.sale_start);
        const ends = isoOrNull(r.sale_end);
        if (starts === false) err(r.line, 'sale_start', 'INVALID');
        if (ends === false) err(r.line, 'sale_end', 'INVALID');
        if (sale && r.price && isInt(r.price) && isInt(sale)) {
          if (BigInt(sale) >= BigInt(r.price)) err(r.line, 'sale_price', 'SALE_PRICE_INVALID');
          if (!starts || (ends && starts && ends <= starts)) err(r.line, 'sale_start', 'SALE_DATES_INVALID');
        }
        const track = r.track_inventory === undefined || r.track_inventory === '' ? (match?.trackInventory ?? false) : bool(r.track_inventory);
        if (track === null) err(r.line, 'track_inventory', 'INVALID');
        const stock = r.stock ? (isInt(r.stock) ? Number(r.stock) : NaN) : null;
        if (stock !== null && Number.isNaN(stock)) err(r.line, 'stock', 'STOCK_QUANTITY_INVALID');
        if (stock !== null && !track) err(r.line, 'stock', 'STOCK_NOT_TRACKED');
        const low = r.low_stock_threshold ? (isInt(r.low_stock_threshold) ? Number(r.low_stock_threshold) : NaN) : null;
        if (low !== null && Number.isNaN(low)) err(r.line, 'low_stock_threshold', 'INVALID');
        const inStock = r.in_stock === undefined || r.in_stock === '' ? (match?.inStock ?? true) : bool(r.in_stock);
        if (inStock === null) err(r.line, 'in_stock', 'INVALID');
        if (match?.archivedAt) match = null;
        variants.push({
          line: r.line,
          existingId: match?.id ?? null,
          sku,
          barcode,
          options: opts ?? {},
          priceMinor: r.price ?? '0',
          salePriceMinor: sale,
          saleStartsAt: starts || null,
          saleEndsAt: ends || null,
          trackInventory: Boolean(track),
          stock: stock !== null && !Number.isNaN(stock) ? stock : null,
          lowStockThreshold: low !== null && !Number.isNaN(low) ? low : null,
          inStock: inStock ?? true,
        });
      }
      plans.push({
        line: first.line,
        existingId: current?.id ?? null,
        fields: {
          nameFr: first.name_fr ?? '',
          nameEn: first.name_en ?? '',
          descriptionFr: first.description_fr || null,
          descriptionEn: first.description_en || null,
          category: first.category || null,
          brand: first.brand || null,
          status: status as PlannedProduct['fields']['status'],
          sizeClass: size as PlannedProduct['fields']['sizeClass'],
          itemClass,
        },
        optionTypes: types,
        variants,
      });
    }
    return { products: plans, errors: errors.sort((a, b) => a.line - b.line), rows: rows.length };
  }

  private async summarise(storeId: string, plan: Awaited<ReturnType<BulkService['plan']>>): Promise<ImportPreview> {
    const ids = plan.products.flatMap((p) => p.variants.map((v) => v.existingId)).filter((x): x is string => x !== null);
    const current = new Map((await this.prisma.variant.findMany({ where: { id: { in: ids }, storeId } })).map((v) => [v.id, v]));
    let priceChanges = 0;
    let stockChanges = 0;
    for (const p of plan.products)
      for (const v of p.variants) {
        const c = v.existingId ? current.get(v.existingId) : undefined;
        if (!c || c.priceMinor.toString() !== v.priceMinor || (c.salePriceMinor?.toString() ?? null) !== v.salePriceMinor) priceChanges++;
        if (v.stock !== null && (!c || c.stockQuantity !== v.stock)) stockChanges++;
      }
    return {
      rows: plan.rows,
      productsCreated: plan.products.filter((p) => !p.existingId).length,
      productsUpdated: plan.products.filter((p) => p.existingId).length,
      variantsCreated: plan.products.reduce((n, p) => n + p.variants.filter((v) => !v.existingId).length, 0),
      variantsUpdated: plan.products.reduce((n, p) => n + p.variants.filter((v) => v.existingId).length, 0),
      priceChanges,
      stockChanges,
      errors: plan.errors,
    };
  }

  /** Preview (apply = false) or apply. Applying a file with errors changes nothing. */
  async import(storeId: string, table: string[][], apply: boolean, reason: string, actor: Actor): Promise<ImportPreview & { applied: boolean }> {
    const plan = await this.plan(storeId, table);
    const preview = await this.summarise(storeId, plan);
    if (!apply || preview.errors.length > 0) return { ...preview, applied: false };
    const store = await this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { currency: true, merchant: { select: { countryCode: true } } } });
    const why = `import: ${reason}`;
    await this.prisma.$transaction(
      async (tx) => {
        for (const p of plan.products) await this.applyProduct(tx, storeId, store.currency, store.merchant.countryCode, p, why, actor);
        await this.audit.record({ actorId: actor.id, action: 'catalogue.imported', targetType: 'store', targetId: storeId, after: { ...preview, errors: undefined }, reason, ip: actor.ip }, tx);
      },
      { timeout: 120_000 }, // not-a-rule: large files
    );
    return { ...preview, applied: true };
  }

  private async applyProduct(tx: Tx, storeId: string, currency: string, countryCode: string, p: PlannedProduct, reason: string, actor: Actor) {
    const cls = await this.products.classRules(countryCode, p.fields.itemClass);
    let productId = p.existingId;
    if (!productId) {
      const created = await tx.product.create({
        data: { ...p.fields, storeId, currency, optionTypes: p.optionTypes as unknown as Prisma.InputJsonValue, ageRestricted: cls.ageRestricted, moderationStatus: cls.restricted ? 'PENDING' : 'NOT_REQUIRED' },
      });
      productId = created.id;
    } else {
      const before = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      const changed = (['nameFr', 'nameEn', 'descriptionFr', 'descriptionEn', 'category', 'brand', 'itemClass'] as const).some((k) => before[k] !== p.fields[k]);
      const moderationStatus = !cls.restricted ? 'NOT_REQUIRED' : before.moderationStatus === 'APPROVED' && !changed ? 'APPROVED' : 'PENDING';
      await tx.product.update({ where: { id: productId }, data: { ...p.fields, ageRestricted: before.ageRestricted || cls.ageRestricted, moderationStatus, version: { increment: 1 } } });
    }
    const maxPos = (await tx.variant.aggregate({ where: { productId }, _max: { position: true } }))._max.position ?? -1;
    let pos = maxPos;
    const hasDefault = (await tx.variant.count({ where: { productId, isDefault: true } })) > 0;
    for (const [i, v] of p.variants.entries()) {
      const prices = this.products.saleData(v);
      if (!v.existingId) {
        const created = await this.products.createVariant(
          tx,
          { id: productId, storeId, currency, optionTypes: p.optionTypes },
          { sku: v.sku ?? undefined, barcode: v.barcode, options: v.options, priceMinor: v.priceMinor, salePriceMinor: v.salePriceMinor, saleStartsAt: v.saleStartsAt, saleEndsAt: v.saleEndsAt, trackInventory: v.trackInventory, inStock: v.inStock, lowStockThreshold: v.lowStockThreshold },
          { isDefault: !hasDefault && i === 0, position: ++pos, actor, reason },
        );
        if (v.stock !== null && v.stock > 0) await this.stock.apply(tx, { variantId: created.id, kind: 'RECEIVED', units: v.stock, reason, actorId: actor.id });
        continue;
      }
      const c = await tx.variant.findUniqueOrThrow({ where: { id: v.existingId } });
      const priceChanged = c.priceMinor !== prices.priceMinor || c.salePriceMinor !== prices.salePriceMinor || c.saleStartsAt?.getTime() !== prices.saleStartsAt?.getTime() || c.saleEndsAt?.getTime() !== prices.saleEndsAt?.getTime();
      await tx.variant.update({
        where: { id: c.id },
        data: {
          ...(v.sku ? { sku: v.sku } : {}),
          barcode: v.barcode,
          options: v.options,
          optionsKey: optionsKey(v.options),
          ...prices,
          trackInventory: v.trackInventory,
          inStock: v.inStock,
          lowStockThreshold: v.lowStockThreshold,
          version: { increment: 1 },
        },
      });
      if (priceChanged) await tx.variantPriceHistory.create({ data: { variantId: c.id, ...prices, actorId: actor.id, reason } });
      if (v.stock !== null && v.trackInventory) await this.stock.setCount(tx, c.id, v.stock, reason, actor.id);
      else await this.stock.refreshAlert(tx, c.id);
    }
  }

  // ───────────── Bulk price, stock and status ─────────────

  /** % (basis points, rounded half-up once per variant) or a fixed amount; preview first, then apply. */
  async price(storeId: string, input: z.infer<typeof BulkPriceInput>, actor: Actor) {
    if (!input.all && !input.variantIds?.length && input.category === undefined) throw badRequest('BULK_TARGET_REQUIRED');
    const variants = await this.prisma.variant.findMany({
      where: { storeId, archivedAt: null, ...(input.variantIds?.length ? { id: { in: input.variantIds } } : {}), ...(input.category !== undefined ? { product: { category: input.category } } : {}) },
      include: { product: { select: { nameFr: true, nameEn: true } } },
      orderBy: { sku: 'asc' },
    });
    if (input.mode === 'PERCENT' && input.value <= -Number(BPS_DENOMINATOR)) throw badRequest('PRICE_INVALID');
    const changes = variants.map((v) => {
      const to = input.mode === 'PERCENT' ? roundHalfUp(v.priceMinor * (BPS_DENOMINATOR + BigInt(input.value)), BPS_DENOMINATOR) : v.priceMinor + BigInt(input.value);
      const problem = to < 0n ? 'PRICE_INVALID' : v.salePriceMinor !== null && v.salePriceMinor >= to ? 'SALE_PRICE_INVALID' : null;
      return { variantId: v.id, sku: v.sku, name: { fr: v.product.nameFr, en: v.product.nameEn }, options: v.options as Record<string, string>, from: v.priceMinor.toString(), to: to.toString(), problem, currency: v.currency };
    });
    const errors = changes.filter((c) => c.problem);
    if (input.apply && errors.length === 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const c of changes) {
          if (c.from === c.to) continue;
          const v = variants.find((x) => x.id === c.variantId) as (typeof variants)[number];
          await tx.variant.update({ where: { id: v.id }, data: { priceMinor: BigInt(c.to), version: { increment: 1 } } });
          await tx.variantPriceHistory.create({ data: { variantId: v.id, priceMinor: BigInt(c.to), salePriceMinor: v.salePriceMinor, saleStartsAt: v.saleStartsAt, saleEndsAt: v.saleEndsAt, actorId: actor.id, reason: `bulk: ${input.reason}` } });
        }
        await this.audit.record({ actorId: actor.id, action: 'catalogue.bulk_price', targetType: 'store', targetId: storeId, after: { mode: input.mode, value: input.value, variants: changes.length }, reason: input.reason, ip: actor.ip }, tx);
      });
    }
    return { applied: input.apply && errors.length === 0, changes, errors: errors.length };
  }

  /** Counted quantities by SKU or variant; untracked variants switch in/out of stock (quantity > 0). */
  async stockUpdate(storeId: string, input: z.infer<typeof BulkStockInput>, actor: Actor) {
    const errors: ImportIssue[] = [];
    const targets: Array<{ id: string; quantity: number; tracked: boolean }> = [];
    for (const [i, r] of input.rows.entries()) {
      const v = await this.prisma.variant.findFirst({ where: { storeId, archivedAt: null, ...(r.variantId ? { id: r.variantId } : { sku: r.sku ?? '' }) }, select: { id: true, trackInventory: true } });
      if (!v) errors.push({ line: i + 1, field: r.variantId ? 'variantId' : 'sku', code: 'VARIANT_NOT_FOUND' });
      else targets.push({ id: v.id, quantity: r.quantity, tracked: v.trackInventory });
    }
    if (errors.length) return { applied: false, updated: 0, errors };
    await this.prisma.$transaction(async (tx) => {
      for (const t of targets) {
        if (t.tracked) await this.stock.setCount(tx, t.id, t.quantity, `bulk: ${input.reason}`, actor.id);
        else await tx.variant.update({ where: { id: t.id }, data: { inStock: t.quantity > 0, version: { increment: 1 } } });
      }
      await this.audit.record({ actorId: actor.id, action: 'catalogue.bulk_stock', targetType: 'store', targetId: storeId, after: { rows: targets.length }, reason: input.reason, ip: actor.ip }, tx);
    });
    return { applied: true, updated: targets.length, errors };
  }

  async status(storeId: string, input: z.infer<typeof BulkStatusInput>, actor: Actor) {
    const r = await this.prisma.$transaction(async (tx) => {
      const res = await tx.product.updateMany({ where: { storeId, id: { in: input.productIds } }, data: { status: input.status, version: { increment: 1 } } });
      await this.audit.record({ actorId: actor.id, action: 'catalogue.bulk_status', targetType: 'store', targetId: storeId, after: { status: input.status, products: res.count }, reason: input.reason, ip: actor.ip }, tx);
      return res.count;
    });
    return { updated: r };
  }

  // ───────────── Reports ─────────────

  /** Sales by variant, best sellers, low stock and stock value (§16.15 merchant reports). */
  async report(storeId: string, from: Date, to: Date) {
    const items = await this.prisma.orderItem.findMany({
      where: { status: 'ACTIVE', order: { storeId, fulfilmentStatus: { in: ['DELIVERED', 'COLLECTED'] }, createdAt: { gte: from, lt: to } } },
      select: { variantId: true, productId: true, nameFr: true, nameEn: true, quantity: true, lineTotalMinor: true, order: { select: { currency: true } } },
    });
    const byVariant = new Map<string, { productId: string | null; name: { fr: string; en: string }; units: number; revenueMinor: bigint; currency: string }>();
    for (const i of items) {
      const k = i.variantId ?? i.productId ?? i.nameFr;
      const cur = byVariant.get(k) ?? { productId: i.productId, name: { fr: i.nameFr, en: i.nameEn }, units: 0, revenueMinor: 0n, currency: i.order.currency };
      cur.units += i.quantity;
      cur.revenueMinor += i.lineTotalMinor;
      byVariant.set(k, cur);
    }
    const sales = [...byVariant.entries()].map(([variantId, s]) => ({ variantId, productId: s.productId, name: s.name, units: s.units, revenue: { amountMinor: s.revenueMinor.toString(), currency: s.currency } }));
    const tracked = await this.prisma.variant.findMany({ where: { storeId, archivedAt: null, trackInventory: true }, select: { stockQuantity: true, priceMinor: true, currency: true } });
    const currency = tracked[0]?.currency ?? items[0]?.order.currency ?? 'XAF';
    const stockValue = tracked.reduce((n, v) => n + BigInt(v.stockQuantity) * v.priceMinor, 0n);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      sales: sales.sort((a, b) => b.units - a.units),
      bestSellers: sales.slice().sort((a, b) => b.units - a.units).slice(0, 10), // not-a-rule: top 10
      stockValue: { amountMinor: stockValue.toString(), currency },
      lowStock: await this.products.alerts(storeId),
    };
  }
}
