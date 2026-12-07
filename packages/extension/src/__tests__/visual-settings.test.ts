import { describe, expect, it } from 'vitest';
import {
  createDefaultView,
  DEFAULT_VISUAL_SETTINGS,
  hexToRgba,
  normalizeVisualSettings,
  serializeViewDeterministic,
} from '@codegraph/shared';

describe('Canvas visual settings', () => {
  it('ships with component grouping disabled and defaults for every visual knob', () => {
    const view = createDefaultView('default');
    expect(view.componentGroupingEnabled).toBe(false);
    expect(view.visual).toEqual(DEFAULT_VISUAL_SETTINGS);
    expect(view.visual.showInspector).toBe(true);
    expect(view.visual.edgeWidth).toBe(2);
  });

  it('merges partial/stale settings onto defaults and clamps ranges', () => {
    const merged = normalizeVisualSettings({
      titleFontSize: 999,
      symbolFontSize: 1,
      borderScale: -5,
      edgeOpacity: 4,
      showMinimap: false,
      accentColor: '#ff0000',
      textColor: 'not-a-color',
    });
    expect(merged.titleFontSize).toBe(22);
    expect(merged.symbolFontSize).toBe(6);
    expect(merged.borderScale).toBe(0.5);
    expect(merged.edgeOpacity).toBe(1);
    expect(merged.showMinimap).toBe(false);
    expect(merged.accentColor).toBe('#ff0000');
    // invalid colors fall back to "inherit theme"
    expect(merged.textColor).toBe('');
    // untouched settings keep defaults
    expect(merged.edgeWidth).toBe(DEFAULT_VISUAL_SETTINGS.edgeWidth);
  });

  it('round-trips visual settings through deterministic serialization', () => {
    const view = createDefaultView('arch');
    view.visual = normalizeVisualSettings({
      ...view.visual,
      titleFontSize: 18,
      symbolFontSize: 13,
      tileRadius: 8,
      showGrid: false,
      accentColor: '#22c55e',
    });

    const parsed = JSON.parse(serializeViewDeterministic(view)) as {
      visual: Record<string, unknown>;
      componentGroupingEnabled: boolean;
    };
    expect(parsed.visual.titleFontSize).toBe(18);
    expect(parsed.visual.symbolFontSize).toBe(13);
    expect(parsed.visual.tileRadius).toBe(8);
    expect(parsed.visual.showGrid).toBe(false);
    expect(parsed.visual.accentColor).toBe('#22c55e');
    expect(parsed.componentGroupingEnabled).toBe(false);
  });

  it('converts hex colors to rgba for derived accent tints', () => {
    expect(hexToRgba('#ff0000', 0.16)).toBe('rgba(255, 0, 0, 0.16)');
    expect(hexToRgba('#0f0', 0.5)).toBe('rgba(0, 255, 0, 0.5)');
  });
});
