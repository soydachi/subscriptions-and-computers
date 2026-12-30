/**
 * Gauge geometry: ten straight blocks over 270 degrees, square ends, 56 by 48
 * px, ten percent each, the last one cut to the exact share.
 */

export type GaugePart = { track: string; lit?: string };

export const GAUGE_BLOCKS = 10;
export const GAUGE_SPAN_DEG = 270;
export const GAUGE_WIDTH = 56;
export const GAUGE_HEIGHT = 48;

const CENTER = 28;
const RADIUS = 23;
const START_DEG = 135;
const SLOT_DEG = GAUGE_SPAN_DEG / GAUGE_BLOCKS;
const GAP_DEG = 2.8;

function point(degrees: number, radius: number): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [CENTER + radius * Math.cos(radians), CENTER + radius * Math.sin(radians)];
}

function fixed(value: number): string {
  return value.toFixed(2);
}

/** One path per block: its track, and the lit share when the gauge has a value. */
export function gaugeParts(value: number | null): GaugePart[] {
  const share =
    value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value)) / 10;
  const parts: GaugePart[] = [];
  for (let index = 0; index < GAUGE_BLOCKS; index += 1) {
    const [x1, y1] = point(START_DEG + SLOT_DEG * index + GAP_DEG, RADIUS);
    const [x2, y2] = point(START_DEG + SLOT_DEG * (index + 1) - GAP_DEG, RADIUS);
    const track = `M${fixed(x1)} ${fixed(y1)}L${fixed(x2)} ${fixed(y2)}`;
    const litShare = Math.max(0, Math.min(1, share - index));
    const part: GaugePart = { track };
    if (litShare > 0.02) {
      const litX = x1 + (x2 - x1) * litShare;
      const litY = y1 + (y2 - y1) * litShare;
      part.lit = `M${fixed(x1)} ${fixed(y1)}L${fixed(litX)} ${fixed(litY)}`;
    }
    parts.push(part);
  }
  return parts;
}
