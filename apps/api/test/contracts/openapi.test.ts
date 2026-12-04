import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { IS_PUBLIC } from '../../src/auth/decorators';
import { buildOpenApi, ROUTES, UNDOCUMENTED_PREFIXES } from '../../src/contracts/openapi';

const SRC = join(__dirname, '../../src');
const VERBS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'generated' ? [] : controllerFiles(p);
    return p.endsWith('.ts') && readFileSync(p, 'utf8').includes('@Controller(') ? [p] : [];
  });
}

/** Every route the controllers declare, with whether it is public. */
async function declaredRoutes() {
  const routes = new Map<string, boolean>();
  for (const file of controllerFiles(SRC)) {
    for (const C of Object.values((await import(file)) as Record<string, unknown>)) {
      if (typeof C !== 'function') continue;
      const base = Reflect.getMetadata(PATH_METADATA, C) as string | undefined;
      if (base === undefined) continue;
      const proto = (C as { prototype: Record<string, object> }).prototype;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name] as object;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
        if (path === undefined || verb === undefined) continue;
        const full = '/' + [base, path].filter((x) => x && x !== '/').join('/');
        routes.set(`${VERBS[verb]} ${full}`, Boolean(Reflect.getMetadata(IS_PUBLIC, handler) ?? Reflect.getMetadata(IS_PUBLIC, C)));
      }
    }
  }
  return routes;
}

describe('OpenAPI document (§16.51)', () => {
  it('documents every route, and only routes that exist, with the right sign-in requirement', async () => {
    const declared = await declaredRoutes();
    expect(declared.size).toBeGreaterThan(90);
    const documented = (r: string) => !UNDOCUMENTED_PREFIXES.some((p) => r.split(' ')[1]?.startsWith(p));
    expect([...declared.keys()].filter((r) => documented(r) && !ROUTES[r]).sort()).toEqual([]);
    expect(Object.keys(ROUTES).filter((r) => !declared.has(r)).sort()).toEqual([]);
    expect(Object.entries(ROUTES).filter(([r, op]) => Boolean(op.public) !== declared.get(r)).map(([r]) => r)).toEqual([]);
  });

  it('builds a valid 3.1 document whose references all resolve', () => {
    const doc = buildOpenApi('test');
    expect(doc.openapi).toBe('3.1.0');
    const refs = new Set<string>();
    JSON.stringify(doc, (k, v: unknown) => {
      if (k === '$ref') refs.add(String(v));
      return v;
    });
    const missing = [...refs].filter((r) => !(r.replace('#/components/schemas/', '') in doc.components.schemas));
    expect(missing).toEqual([]);
    expect(doc.paths['/v1/orders']).toHaveProperty('post.parameters.0.name', 'Idempotency-Key');
  });
});
