import { describe, expect, it } from 'vitest';
import { parseCsv, safeCell, toCsv } from '../../src/catalogue/bulk/csv';

describe('catalogue CSV', () => {
  it('reads semicolons, quotes, CRLF and a BOM', () => {
    const rows = parseCsv('﻿sku;name_fr;price\r\nA-1;"Robe ""wax"", rouge";15000\r\n\r\nB-2;Pagne;9000');
    expect(rows).toEqual([
      ['sku', 'name_fr', 'price'],
      ['A-1', 'Robe "wax", rouge', '15000'],
      ['B-2', 'Pagne', '9000'],
    ]);
  });
  it('reads commas and multi-line quoted fields', () => {
    expect(parseCsv('a,b\n"x\ny",2\n')).toEqual([
      ['a', 'b'],
      ['x\ny', '2'],
    ]);
  });
  it('round-trips what it writes', () => {
    const data = [
      ['sku', 'name'],
      ['A;1', 'Il dit "oui"'],
    ];
    expect(parseCsv(toCsv(data))).toEqual(data);
  });
  it('neutralises formulas in text cells', () => {
    expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(safeCell('Robe')).toBe('Robe');
  });
});
