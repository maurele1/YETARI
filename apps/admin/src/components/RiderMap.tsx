'use client';

import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { colors } from '@yetari/ui';
import { useEffect, useRef } from 'react';

export interface RiderPin {
  id: string;
  label: string;
  lat: number;
  lng: number;
  stale: boolean;
}

/**
 * Riders' last known positions (§12.1): fresh positions in navy, stale ones
 * in the error colour with the time in the label. Leaflet loads only when the
 * map is shown (lazy map, §12).
 */
export function RiderMap({ pins, tileUrl, attribution, center }: { pins: RiderPin[]; tileUrl: string; attribution: string; center: [number, number] }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const L = useRef<typeof Leaflet | null>(null);

  const draw = () => {
    const leaflet = L.current;
    if (!leaflet || !map.current || !layer.current) return;
    layer.current.clearLayers();
    const bounds: Array<[number, number]> = [];
    for (const p of pins) {
      leaflet
        .circleMarker([p.lat, p.lng], { radius: 8, color: p.stale ? colors.status.error : colors.brand.navy, fillOpacity: 0.8, dashArray: p.stale ? '3 3' : undefined })
        .bindTooltip(p.label, { permanent: pins.length <= 15 })
        .addTo(layer.current);
      bounds.push([p.lat, p.lng]);
    }
    if (bounds.length > 0) map.current.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  };

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((mod) => {
      if (cancelled || !el.current || map.current) return;
      const leaflet = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as typeof Leaflet);
      L.current = leaflet;
      map.current = leaflet.map(el.current).setView(center, 13);
      leaflet.tileLayer(tileUrl, { maxZoom: 19, attribution }).addTo(map.current);
      layer.current = leaflet.layerGroup().addTo(map.current);
      draw();
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // The map is created once; pins are redrawn by the effect below.
  }, []);
  useEffect(draw, [pins]);

  return <div ref={el} className="border-border-subtle h-96 w-full rounded-lg border" role="region" aria-label={attribution} />;
}
