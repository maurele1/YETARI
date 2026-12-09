import { useState } from 'react';
import { Image, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Polygon } from 'react-native-svg';
import { colors, radius, spacing } from '../../tokens';
import { Text } from '../Text';

const TILE = 256; // not-a-rule: web map tile size in pixels
const MIN_ZOOM = 10; // not-a-rule: whole-city view
const MAX_ZOOM = 17; // not-a-rule: street level
const PADDING = 36; // not-a-rule: space kept around the points, in pixels
const MARKER = 28; // not-a-rule: marker size, in pixels (touch-friendly)

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  /** One letter or digit shown in the marker; the meaning is always given in text next to the map. */
  mark: string;
  tone: 'navy' | 'gold' | 'success' | 'pending';
}

export interface TileMapProps {
  points: MapPoint[];
  /** A zone outline (GeoJSON MultiPolygon coordinates), e.g. when only a zone was given (§16.23). */
  area?: number[][][][] | null;
  /** A straight guide line between two points of `points` (by id); the road route is in the text. */
  line?: [string, string] | null;
  /** Tile URL template with {z}, {x} and {y}, from the app's configuration (MapsProvider choice, §16.22). */
  tileUrl: string;
  attribution: string;
  height?: number;
  accessibilityLabel: string;
}

const project = (lat: number, lng: number, z: number) => {
  const scale = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
};

const toneColor: Record<MapPoint['tone'], string> = { navy: colors.brand.navy, gold: colors.brand.gold, success: colors.status.success, pending: colors.status.pending };
const toneText: Record<MapPoint['tone'], string> = { navy: colors.text.onNavy, gold: colors.text.onGold, success: colors.text.onStatus, pending: colors.text.onStatus };

/**
 * A light map for weak networks (§12): a handful of map tiles as plain
 * images, with markers, an optional zone outline and a guide line. No map SDK,
 * no API key, works the same on Android and the web. Only shown when there is
 * something to place; the screen always says the same things in text.
 */
export function TileMap({ points, area, line, tileUrl, attribution, height = 220, accessibilityLabel }: TileMapProps) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width));
  const all = [...points.map((p) => [p.lng, p.lat]), ...(area ?? []).flat(2)] as number[][];
  if (all.length === 0) return null;

  let z = MAX_ZOOM;
  if (width > 0) {
    for (; z > MIN_ZOOM; z -= 1) {
      const px = all.map(([lng, lat]) => project(lat as number, lng as number, z));
      const w = Math.max(...px.map((p) => p.x)) - Math.min(...px.map((p) => p.x));
      const h = Math.max(...px.map((p) => p.y)) - Math.min(...px.map((p) => p.y));
      if (w <= width - 2 * PADDING && h <= height - 2 * PADDING) break;
    }
  }
  const px = all.map(([lng, lat]) => project(lat as number, lng as number, z));
  const cx = (Math.max(...px.map((p) => p.x)) + Math.min(...px.map((p) => p.x))) / 2;
  const cy = (Math.max(...px.map((p) => p.y)) + Math.min(...px.map((p) => p.y))) / 2;
  const left = cx - width / 2;
  const top = cy - height / 2;
  const at = (lat: number, lng: number) => {
    const p = project(lat, lng, z);
    return { x: p.x - left, y: p.y - top };
  };

  const tiles: Array<{ key: string; uri: string; x: number; y: number }> = [];
  if (width > 0) {
    const max = 2 ** z;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx += 1) {
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty += 1) {
        if (ty < 0 || ty >= max) continue;
        const wx = ((tx % max) + max) % max;
        tiles.push({ key: `${z}/${tx}/${ty}`, uri: tileUrl.replace('{z}', String(z)).replace('{x}', String(wx)).replace('{y}', String(ty)), x: tx * TILE - left, y: ty * TILE - top });
      }
    }
  }
  const byId = new Map(points.map((p) => [p.id, p]));
  const a = line ? byId.get(line[0]) : undefined;
  const b = line ? byId.get(line[1]) : undefined;

  return (
    <View style={[styles.box, { height }]} onLayout={onLayout} accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      {tiles.map((tile) => (
        <Image key={tile.key} source={{ uri: tile.uri }} style={[styles.tile, { left: tile.x, top: tile.y }]} />
      ))}
      {width > 0 ? (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          {(area ?? []).map((poly, i) => (
            <Polygon
              key={i}
              points={(poly[0] ?? []).map(([lng, lat]) => at(lat as number, lng as number)).map((p) => `${p.x},${p.y}`).join(' ')}
              fill={colors.brand.gold}
              fillOpacity={0.18}
              stroke={colors.brand.navy}
              strokeWidth={2}
            />
          ))}
          {a && b ? <Line x1={at(a.lat, a.lng).x} y1={at(a.lat, a.lng).y} x2={at(b.lat, b.lng).x} y2={at(b.lat, b.lng).y} stroke={colors.brand.navy} strokeWidth={3} strokeDasharray="8 6" /> : null}
        </Svg>
      ) : null}
      {width > 0
        ? points.map((p) => {
            const q = at(p.lat, p.lng);
            return (
              <View key={p.id} style={[styles.marker, { left: q.x - MARKER / 2, top: q.y - MARKER / 2, backgroundColor: toneColor[p.tone] }]}>
                <Text weight="semibold" style={{ color: toneText[p.tone] }}>
                  {p.mark}
                </Text>
              </View>
            );
          })
        : null}
      <Text variant="bodySmall" tone="secondary" style={styles.attribution}>
        {attribution}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden', borderRadius: radius.md, backgroundColor: colors.border.subtle },
  tile: { position: 'absolute', width: TILE, height: TILE },
  marker: { position: 'absolute', width: MARKER, height: MARKER, borderRadius: MARKER / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface.card },
  attribution: { position: 'absolute', right: spacing[1], bottom: 0, backgroundColor: colors.surface.card, paddingHorizontal: spacing[1] },
});
