import type { Country } from '../lib/types';

/** Plain GET form: country → city → zone. Most specific selection is the scope. */
export function ScopePicker({
  countries,
  zones,
  value,
  labels,
  locale,
}: {
  countries: Country[];
  zones: { id: string; nameFr: string; nameEn: string }[];
  value: { country?: string; city?: string; zone?: string };
  labels: {
    scope: string;
    platform: string;
    country: string;
    city: string;
    zone: string;
    apply: string;
  };
  locale: 'fr' | 'en';
}) {
  const country = countries.find((c) => c.code === value.country);
  const name = (x: { nameFr: string; nameEn: string }) => (locale === 'fr' ? x.nameFr : x.nameEn);
  const select = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1';
  return (
    <form
      method="get"
      className="bg-surface-card shadow-card flex flex-wrap items-end gap-4 rounded-lg p-4"
    >
      <span className="text-label font-semibold">{labels.scope}</span>
      <label className="flex flex-col text-caption">
        {labels.country}
        <select name="country" defaultValue={value.country ?? ''} className={select}>
          <option value="">{labels.platform}</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {name(c)} ({c.code})
            </option>
          ))}
        </select>
      </label>
      {country ? (
        <label className="flex flex-col text-caption">
          {labels.city}
          <select name="city" defaultValue={value.city ?? ''} className={select}>
            <option value="">—</option>
            {country.cities.map((c) => (
              <option key={c.id} value={c.id}>
                {name(c)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {value.city && zones.length > 0 ? (
        <label className="flex flex-col text-caption">
          {labels.zone}
          <select name="zone" defaultValue={value.zone ?? ''} className={select}>
            <option value="">—</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {name(z)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button className="border-brand-navy text-brand-navy rounded-md border-2 px-4 py-1 font-semibold">
        {labels.apply}
      </button>
    </form>
  );
}
