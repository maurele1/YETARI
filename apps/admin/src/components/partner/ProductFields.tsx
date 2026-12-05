import { getTranslator } from '../../app/i18n';
import { ITEM_CLASSES } from '../../lib/partner';
import { field, label } from './styles';

type T = Awaited<ReturnType<typeof getTranslator>>['t'];

/** Shared product fields (new and edit). */
export function ProductFields({ t, p }: { t: T; p?: { nameFr: string; nameEn: string; descriptionFr: string | null; descriptionEn: string | null; category: string | null; brand: string | null; itemClass: string | null; status: string } }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          <span>{t('partner.portal.nameFr')}</span>
          <input name="nameFr" required maxLength={200} defaultValue={p?.nameFr} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.nameEn')}</span>
          <input name="nameEn" required maxLength={200} defaultValue={p?.nameEn} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.descriptionFr')}</span>
          <textarea name="descriptionFr" rows={3} maxLength={4000} defaultValue={p?.descriptionFr ?? ''} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.descriptionEn')}</span>
          <textarea name="descriptionEn" rows={3} maxLength={4000} defaultValue={p?.descriptionEn ?? ''} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.category')}</span>
          <input name="category" maxLength={80} defaultValue={p?.category ?? ''} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.brand')}</span>
          <input name="brand" maxLength={80} defaultValue={p?.brand ?? ''} className={field} />
        </label>
        <label className={label}>
          <span>{t('partner.portal.itemClass')}</span>
          <select name="itemClass" defaultValue={p?.itemClass ?? ''} className={field}>
            <option value="">{t('partner.portal.itemClassNone')}</option>
            {ITEM_CLASSES.map((c) => (
              <option key={c} value={c}>
                {t(`partner.itemClass.${c}` as Parameters<T>[0])}
              </option>
            ))}
          </select>
          <span className="text-text-secondary">{t('partner.portal.itemClassHelp')}</span>
        </label>
        <label className={label}>
          <span>{t('partner.portal.productStatus')}</span>
          <select name="status" defaultValue={p?.status ?? 'DRAFT'} className={field}>
            {['DRAFT', 'ACTIVE', 'ARCHIVED'].map((s) => (
              <option key={s} value={s}>
                {t(`partner.status.${s}` as Parameters<T>[0])}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}
