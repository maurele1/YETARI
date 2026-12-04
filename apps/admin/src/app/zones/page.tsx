import { ApiError } from '../../components/ApiError';
import { Nav } from '../../components/Nav';
import { ZoneMap, type ZoneRow } from '../../components/ZoneMap';
import { adminApi } from '../../lib/api';
import { loadScopeOptions } from '../../lib/scope-data';
import { getTranslator } from '../i18n';

export const dynamic = 'force-dynamic';

const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1 text-bodySmall';
/** Map tiles: OpenStreetMap by default (attribution shown); a hosted provider can be set per environment. */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/** Admin map tools (§16.22): operating zones, neighbourhoods, restricted and night zones of a city. */
export default async function ZonesPage({ searchParams }: { searchParams: Promise<{ city?: string }> }) {
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const options = await loadScopeOptions();
  const cities = options.countries.flatMap((c) => c.cities.map((city) => ({ ...city, countryCode: c.code })));
  const city = cities.find((c) => c.id === sp.city) ?? cities[0];
  const zones = city ? await adminApi<ZoneRow[]>(`/v1/admin/geo/cities/${city.id}/zones`) : null;

  return (
    <>
      <Nav active="zones" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-heading font-bold">{t('admin.zones.title')}</h1>
          <p className="text-text-secondary text-bodySmall">{t('admin.zones.intro')}</p>
        </div>
        <form className="bg-surface-card shadow-card flex flex-wrap items-end gap-3 rounded-lg p-4">
          <label className="flex flex-col text-bodySmall">
            {t('admin.scope.city')}
            <select name="city" defaultValue={city?.id} className={input}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.countryCode} · {lang === 'en' ? c.nameEn : c.nameFr}
                </option>
              ))}
            </select>
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-1 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>
        {!city ? <ApiError message={t('admin.pricing.noCity')} /> : null}
        {zones && !zones.ok ? <ApiError message={zones.message ?? t('errors.generic')} /> : null}
        {city && zones?.ok ? (
          <ZoneMap
            cityId={city.id}
            zones={zones.data}
            tileUrl={TILE_URL}
            labels={{
              draw: t('admin.zones.draw'),
              finish: t('admin.zones.finish'),
              undo: t('admin.zones.undo'),
              cancel: t('admin.zones.cancel'),
              drawHelp: t('admin.zones.drawHelp'),
              points: t('admin.zones.points'),
              newZone: t('admin.zones.newZone'),
              editZone: t('admin.zones.editZone'),
              slug: t('admin.zones.slug'),
              nameFr: t('admin.zones.nameFr'),
              nameEn: t('admin.zones.nameEn'),
              kind: t('admin.zones.kind'),
              kinds: {
                OPERATING: t('admin.zones.kind.OPERATING'),
                NEIGHBOURHOOD: t('admin.zones.kind.NEIGHBOURHOOD'),
                RESTRICTED: t('admin.zones.kind.RESTRICTED'),
                NIGHT: t('admin.zones.kind.NIGHT'),
              },
              enabled: t('admin.zones.enabled'),
              reason: t('admin.rules.reason'),
              save: t('admin.zones.save'),
              redraw: t('admin.zones.redraw'),
              archive: t('admin.zones.archive'),
              archiveReason: t('admin.zones.archiveReason'),
              saved: t('admin.rules.saved'),
              importTitle: t('admin.zones.importTitle'),
              importPaste: t('admin.zones.importPaste'),
              importFile: t('admin.zones.importFile'),
              importRun: t('admin.zones.importRun'),
              imported: t('admin.zones.imported'),
              exportLink: t('admin.zones.export'),
              noShape: t('admin.zones.selectHelp'),
              errorTitle: t('admin.error.title'),
              attribution: '© OpenStreetMap',
              lang,
            }}
          />
        ) : null}
      </main>
    </>
  );
}
