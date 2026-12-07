/**
 * User-customizable visual settings for the CodeGraph canvas.
 * Persisted per-view inside `.codegraph/*.json` so each workspace keeps its own look.
 *
 * Color fields use an empty string to mean "inherit from the active VS Code theme".
 */

export interface VisualSettings {
  // Chrome
  showInspector: boolean;
  showMinimap: boolean;
  showGrid: boolean;
  showZoomPill: boolean;
  showNodeToolbar: boolean;

  // Typography (design px; on-screen size is capped while zooming in)
  titleFontSize: number;
  symbolFontSize: number;

  // Lines, borders & tiles
  edgeWidth: number;
  edgeOpacity: number;
  borderScale: number;
  tileRadius: number;
  tilePadding: number;

  // Colors ('' = follow the active theme)
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  surfaceAltColor: string;
  borderColor: string;
  textColor: string;
  mutedTextColor: string;
  directoryBorderColor: string;
}

export const DEFAULT_VISUAL_SETTINGS: VisualSettings = {
  showInspector: true,
  showMinimap: true,
  showGrid: true,
  showZoomPill: true,
  showNodeToolbar: true,

  titleFontSize: 14,
  symbolFontSize: 11,

  edgeWidth: 2,
  edgeOpacity: 0.8,
  borderScale: 1,
  tileRadius: 3,
  tilePadding: 3,

  accentColor: '',
  backgroundColor: '',
  surfaceColor: '',
  surfaceAltColor: '',
  borderColor: '',
  textColor: '',
  mutedTextColor: '',
  directoryBorderColor: '',
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function color(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  if (value === '') return '';
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value : fallback;
}

/**
 * Merges a (possibly partial or stale) persisted settings object onto the defaults,
 * clamping numeric ranges so hand-edited JSON can never break rendering.
 */
export function normalizeVisualSettings(input?: Partial<VisualSettings> | null): VisualSettings {
  const src = (input ?? {}) as Partial<VisualSettings>;
  const d = DEFAULT_VISUAL_SETTINGS;
  return {
    showInspector: bool(src.showInspector, d.showInspector),
    showMinimap: bool(src.showMinimap, d.showMinimap),
    showGrid: bool(src.showGrid, d.showGrid),
    showZoomPill: bool(src.showZoomPill, d.showZoomPill),
    showNodeToolbar: bool(src.showNodeToolbar, d.showNodeToolbar),

    titleFontSize: clampNumber(src.titleFontSize, d.titleFontSize, 8, 22),
    symbolFontSize: clampNumber(src.symbolFontSize, d.symbolFontSize, 6, 18),

    edgeWidth: clampNumber(src.edgeWidth, d.edgeWidth, 0.5, 6),
    edgeOpacity: clampNumber(src.edgeOpacity, d.edgeOpacity, 0.1, 1),
    borderScale: clampNumber(src.borderScale, d.borderScale, 0.5, 3),
    tileRadius: clampNumber(src.tileRadius, d.tileRadius, 0, 12),
    tilePadding: clampNumber(src.tilePadding, d.tilePadding, 0, 10),

    accentColor: color(src.accentColor, d.accentColor),
    backgroundColor: color(src.backgroundColor, d.backgroundColor),
    surfaceColor: color(src.surfaceColor, d.surfaceColor),
    surfaceAltColor: color(src.surfaceAltColor, d.surfaceAltColor),
    borderColor: color(src.borderColor, d.borderColor),
    textColor: color(src.textColor, d.textColor),
    mutedTextColor: color(src.mutedTextColor, d.mutedTextColor),
    directoryBorderColor: color(src.directoryBorderColor, d.directoryBorderColor),
  };
}

export function isDefaultVisualSettings(visual: VisualSettings): boolean {
  return (Object.keys(DEFAULT_VISUAL_SETTINGS) as Array<keyof VisualSettings>).every(
    (key) => visual[key] === DEFAULT_VISUAL_SETTINGS[key]
  );
}

/** Converts a #rgb / #rrggbb / #rrggbbaa hex string to an rgba() color. */
export function hexToRgba(hex: string, alpha: number): string {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) {
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (h.length === 8) h = h.slice(0, 6);
  const n = Number.parseInt(h, 16);
  if (!Number.isFinite(n)) return hex;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
