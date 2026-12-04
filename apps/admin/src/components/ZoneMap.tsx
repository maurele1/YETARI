'use client';

import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { colors } from '@yetari/ui';
import { useActionState, useEffect, useRef, useState } from 'react';
import { archiveZone, importZones, saveZone, type ZoneActionState } from '../app/zones/actions';
import { Feedback } from './Feedback';

export interface ZoneRow {
  id: string;
  slug: string;
  nameFr: string;
  nameEn: string;
  kind: 'OPERATING' | 'NEIGHBOURHOOD' | 'RESTRICTED' | 'NIGHT';
  enabled: boolean;
  area: { type: 'MultiPolygon'; coordinates: number[][][][] };
}

export interface ZoneMapLabels {
  draw: string;
  finish: string;
  undo: string;
  cancel: string;
  drawHelp: string;
  points: string;
  newZone: string;
  editZone: string;
  slug: string;
  nameFr: string;
  nameEn: string;
  kind: string;
  kinds: Record<ZoneRow['kind'], string>;
  enabled: string;
  reason: string;
  save: string;
  redraw: string;
  archive: string;
  archiveReason: string;
  saved: string;
  importTitle: string;
  importPaste: string;
  importFile: string;
  importRun: string;
  imported: string;
  exportLink: string;
  noShape: string;
  errorTitle: string;
  attribution: string;
  lang: 'fr' | 'en';
}

/** Zone outlines: kind is also in the tooltip and legend, never colour alone (§2B.2). */
const COLOURS: Record<ZoneRow['kind'], string> = { OPERATING: colors.brand.navy, NEIGHBOURHOOD: colors.status.success, RESTRICTED: colors.status.error, NIGHT: colors.text.secondary };
const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1 text-bodySmall';
const primary = 'bg-brand-gold text-text-onGold rounded-md px-4 py-2 text-bodySmall font-semibold disabled:opacity-50';
const secondary = 'border-brand-navy text-brand-navy rounded-md border px-3 py-1 text-bodySmall disabled:opacity-50';
/** Map view when a city has no zone yet (Douala, the pilot city). Display only. */
const DEFAULT_VIEW: [number, number] = [4.05, 9.7];

/**
 * Admin map tools (§16.22): see every zone of a city, draw a new zone or
 * neighbourhood by clicking its corners, redraw a shape, archive, and
 * import/export GeoJSON. The API validates every shape (PostGIS).
 */
export function ZoneMap({ cityId, zones, tileUrl, labels }: { cityId: string; zones: ZoneRow[]; tileUrl: string; labels: ZoneMapLabels }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const drawLayer = useRef<Leaflet.LayerGroup | null>(null);
  const zoneLayer = useRef<Leaflet.LayerGroup | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [points, setPoints] = useState<Array<[number, number]>>([]);
  const [selected, setSelected] = useState<ZoneRow | null>(null);
  const drawingRef = useRef(false);
  drawingRef.current = drawing;

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((mod) => {
      if (cancelled || !el.current || map.current) return;
      const leaflet = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as typeof Leaflet);
      L.current = leaflet;
      const m = leaflet.map(el.current).setView(DEFAULT_VIEW, 13);
      leaflet.tileLayer(tileUrl, { maxZoom: 19, attribution: labels.attribution }).addTo(m);
      zoneLayer.current = leaflet.layerGroup().addTo(m);
      drawLayer.current = leaflet.layerGroup().addTo(m);
      m.on('click', (e: Leaflet.LeafletMouseEvent) => {
        if (drawingRef.current) setPoints((p) => [...p, [Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]]);
      });
      map.current = m;
      renderZones();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // The map is created once; zones are redrawn by the effect below.
  }, []);

  function renderZones() {
    const leaflet = L.current;
    if (!leaflet || !map.current || !zoneLayer.current) return;
    zoneLayer.current.clearLayers();
    const all = leaflet.featureGroup();
    for (const z of zones) {
      const layer = leaflet.geoJSON(z.area as GeoJSON.MultiPolygon, {
        style: { color: COLOURS[z.kind], weight: 2, fillOpacity: z.enabled ? 0.15 : 0.03, dashArray: z.enabled ? undefined : '4 4' },
      });
      layer.bindTooltip(`${labels.lang === 'en' ? z.nameEn : z.nameFr} · ${labels.kinds[z.kind]}`);
      layer.on('click', () => {
        if (!drawingRef.current) setSelected(z);
      });
      layer.addTo(zoneLayer.current);
      all.addLayer(layer);
    }
    if (zones.length > 0) map.current.fitBounds(all.getBounds(), { padding: [20, 20] });
  }

  useEffect(renderZones, [zones]);

  useEffect(() => {
    const leaflet = L.current;
    if (!leaflet || !drawLayer.current) return;
    drawLayer.current.clearLayers();
    const latlngs = points.map(([lng, lat]) => [lat, lng] as [number, number]);
    if (latlngs.length > 0) leaflet.polyline(drawing ? latlngs : [...latlngs, latlngs[0] as [number, number]], { color: colors.brand.gold, weight: 3 }).addTo(drawLayer.current);
    for (const p of latlngs) leaflet.circleMarker(p, { radius: 4, color: colors.brand.navy }).addTo(drawLayer.current);
  }, [points, drawing]);

  const polygon = points.length >= 3 && !drawing ? { type: 'Polygon', coordinates: [[...points, points[0]]] } : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {!drawing ? (
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setPoints([]);
              setDrawing(true);
            }}
          >
            {labels.draw}
          </button>
        ) : (
          <>
            <button type="button" className={primary} disabled={points.length < 3} onClick={() => setDrawing(false)}>
              {labels.finish}
            </button>
            <button type="button" className={secondary} disabled={points.length === 0} onClick={() => setPoints((p) => p.slice(0, -1))}>
              {labels.undo}
            </button>
            <button
              type="button"
              className={secondary}
              onClick={() => {
                setDrawing(false);
                setPoints([]);
              }}
            >
              {labels.cancel}
            </button>
            <span className="text-text-secondary text-bodySmall">
              {labels.drawHelp} · {points.length} {labels.points}
            </span>
          </>
        )}
        <a href={`/zones/geojson?city=${cityId}`} className="text-brand-navy ml-auto text-bodySmall font-semibold underline">
          {labels.exportLink}
        </a>
      </div>
      <div ref={el} className="border-border-subtle h-[480px] w-full rounded-lg border" role="application" aria-label={labels.draw} />
      <div className="grid gap-4 md:grid-cols-2">
        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{labels.newZone}</h2>
          <NewZoneForm key={JSON.stringify(polygon)} cityId={cityId} polygon={polygon} labels={labels} />
        </section>
        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{labels.editZone}</h2>
          {selected ? (
            <EditZoneForm key={selected.id} zone={selected} polygon={polygon} labels={labels} />
          ) : (
            <p className="text-text-secondary text-bodySmall">{labels.noShape}</p>
          )}
        </section>
      </div>
      <section className="bg-surface-card shadow-card rounded-lg p-4">
        <h2 className="text-title mb-3 font-bold">{labels.importTitle}</h2>
        <ImportForm cityId={cityId} labels={labels} />
      </section>
    </div>
  );
}

function Result({ state, labels }: { state: ZoneActionState; labels: ZoneMapLabels }) {
  if (state.ok === true) return <Feedback kind="success">{state.created !== undefined ? `${labels.imported} +${state.created} / ${state.updated}` : labels.saved}</Feedback>;
  if (state.ok === false)
    return (
      <Feedback kind="error">
        {labels.errorTitle} : {state.message}
      </Feedback>
    );
  return null;
}

function NewZoneForm({ cityId, polygon, labels }: { cityId: string; polygon: object | null; labels: ZoneMapLabels }) {
  const [state, action, busy] = useActionState<ZoneActionState, FormData>(saveZone, { ok: null });
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="cityId" value={cityId} />
      <input type="hidden" name="area" value={polygon ? JSON.stringify(polygon) : ''} />
      {!polygon ? <p className="text-text-secondary text-bodySmall">{labels.drawHelp}</p> : null}
      <label className="flex flex-col text-bodySmall">
        {labels.slug}
        <input name="slug" required pattern="[a-z0-9-]{2,60}" placeholder="bonapriso" className={input} />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.nameFr}
        <input name="nameFr" required className={input} />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.nameEn}
        <input name="nameEn" required className={input} />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.kind}
        <select name="kind" defaultValue="NEIGHBOURHOOD" className={input}>
          {(Object.keys(labels.kinds) as ZoneRow['kind'][]).map((k) => (
            <option key={k} value={k}>
              {labels.kinds[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-bodySmall">
        <input type="checkbox" name="enabled" /> {labels.enabled}
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.reason}
        <input name="reason" required minLength={3} className={input} />
      </label>
      <div>
        <button disabled={busy || !polygon} className={primary}>
          {labels.save}
        </button>
      </div>
      <Result state={state} labels={labels} />
    </form>
  );
}

function EditZoneForm({ zone, polygon, labels }: { zone: ZoneRow; polygon: object | null; labels: ZoneMapLabels }) {
  const [state, action, busy] = useActionState<ZoneActionState, FormData>(saveZone, { ok: null });
  const [archived, archive, archiving] = useActionState<ZoneActionState, FormData>(archiveZone, { ok: null });
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="zoneId" value={zone.id} />
        <input type="hidden" name="enabledChoice" value="" />
        <p className="text-bodySmall">
          <code>{zone.slug}</code> · {labels.kinds[zone.kind]}
        </p>
        <label className="flex flex-col text-bodySmall">
          {labels.nameFr}
          <input name="nameFr" defaultValue={zone.nameFr} className={input} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.nameEn}
          <input name="nameEn" defaultValue={zone.nameEn} className={input} />
        </label>
        <label className="flex items-center gap-2 text-bodySmall">
          <input type="checkbox" name="enabledChoice" defaultChecked={zone.enabled} /> {labels.enabled}
        </label>
        <label className="flex items-center gap-2 text-bodySmall">
          <input type="checkbox" name="useDrawn" disabled={!polygon} /> {labels.redraw}
        </label>
        <input type="hidden" name="area" value={polygon ? JSON.stringify(polygon) : ''} disabled={!polygon} />
        <label className="flex flex-col text-bodySmall">
          {labels.reason}
          <input name="reason" required minLength={3} className={input} />
        </label>
        <div>
          <button disabled={busy} className={primary}>
            {labels.save}
          </button>
        </div>
        <Result state={state} labels={labels} />
      </form>
      <form action={archive} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="zoneId" value={zone.id} />
        <input name="reason" required placeholder={labels.archiveReason} aria-label={labels.archiveReason} className={input} />
        <button disabled={archiving} className={secondary}>
          {labels.archive}
        </button>
        <Result state={archived} labels={labels} />
      </form>
    </div>
  );
}

function ImportForm({ cityId, labels }: { cityId: string; labels: ZoneMapLabels }) {
  const [state, action, busy] = useActionState<ZoneActionState, FormData>(importZones, { ok: null });
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="cityId" value={cityId} />
      <label className="flex flex-col text-bodySmall">
        {labels.importPaste}
        <textarea name="geojson" rows={4} className={`${input} font-mono`} placeholder='{"type":"FeatureCollection","features":[...]}' />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.importFile}
        <input type="file" name="file" accept=".geojson,.json,application/geo+json,application/json" className="text-bodySmall" />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.reason}
        <input name="reason" required minLength={3} className={input} />
      </label>
      <div>
        <button disabled={busy} className={primary}>
          {labels.importRun}
        </button>
      </div>
      <Result state={state} labels={labels} />
    </form>
  );
}
