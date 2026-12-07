import React, { useMemo } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { VisualSettings } from '@codegraph/shared';
import { DEFAULT_VISUAL_SETTINGS } from '@codegraph/shared';
import { useCanvasStore } from '../store/canvas-store';

interface ToggleRowProps {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, hint, value, onChange }) => (
  <label className="cg-settings-row cg-settings-toggle">
    <span className="cg-settings-label">
      {label}
      {hint && <span className="cg-settings-hint">{hint}</span>}
    </span>
    <input
      type="checkbox"
      className="cg-settings-check"
      checked={value}
      onChange={(e) => onChange(e.target.checked)}
    />
  </label>
);

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  suffix = 'px',
  onChange,
}) => (
  <label className="cg-settings-row">
    <span className="cg-settings-label">{label}</span>
    <div className="cg-settings-slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="cg-settings-value">
        {value}
        {suffix}
      </span>
    </div>
  </label>
);

interface ColorRowProps {
  label: string;
  cssVar: string;
  value: string;
  onChange: (value: string) => void;
}

const ColorRow: React.FC<ColorRowProps> = ({ label, cssVar, value, onChange }) => {
  const themeColor = useMemo(() => {
    if (typeof window === 'undefined') return '#888888';
    const raw = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw) ? raw : '#888888';
  }, [cssVar]);

  return (
    <div className="cg-settings-row">
      <span className="cg-settings-label">{label}</span>
      <div className="cg-settings-color">
        <input
          type="color"
          value={value || themeColor}
          onChange={(e) => onChange(e.target.value)}
          title={value ? 'Custom color' : 'Following active VS Code theme'}
        />
        <button
          className={`cg-btn cg-settings-theme-btn ${value ? '' : 'active'}`}
          onClick={() => onChange('')}
          title="Follow the active VS Code theme"
        >
          Theme
        </button>
      </div>
    </div>
  );
};

const COLOR_ROWS: Array<{ key: keyof VisualSettings; label: string; cssVar: string }> = [
  { key: 'accentColor', label: 'Accent / selection', cssVar: '--cg-accent' },
  { key: 'backgroundColor', label: 'Canvas background', cssVar: '--cg-bg' },
  { key: 'surfaceColor', label: 'Node surface', cssVar: '--cg-surface' },
  { key: 'surfaceAltColor', label: 'Header / chip surface', cssVar: '--cg-surface-2' },
  { key: 'borderColor', label: 'Borders & grid', cssVar: '--cg-border' },
  { key: 'textColor', label: 'Primary text', cssVar: '--cg-text' },
  { key: 'mutedTextColor', label: 'Muted text', cssVar: '--cg-text-muted' },
  { key: 'directoryBorderColor', label: 'Directory border', cssVar: '--cg-dir-border' },
];

export const SettingsModal: React.FC = React.memo(() => {
  const open = useCanvasStore((s) => s.settingsOpen);
  const visual = useCanvasStore((s) => s.view.visual);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const updateVisualSettings = useCanvasStore((s) => s.updateVisualSettings);
  const resetVisualSettings = useCanvasStore((s) => s.resetVisualSettings);

  if (!open || !visual) return null;

  const set = <K extends keyof VisualSettings>(key: K) => (value: VisualSettings[K]) =>
    updateVisualSettings({ [key]: value } as Partial<VisualSettings>);

  return (
    <div
      className="cg-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false);
      }}
    >
      <div className="cg-modal" role="dialog" aria-label="CodeGraph canvas settings">
        <div className="cg-modal-header">
          <div>
            <div className="cg-modal-title">Canvas Settings</div>
            <div className="cg-modal-subtitle">
              Saved to <code>.codegraph/</code> · applies to this workspace & view
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="cg-btn"
              onClick={resetVisualSettings}
              title="Restore all canvas appearance defaults"
            >
              <RotateCcw size={13} /> Reset
            </button>
            <button className="cg-btn" onClick={() => setSettingsOpen(false)} title="Close settings">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="cg-modal-body">
          <section className="cg-settings-section">
            <div className="cg-section-title">Layout & Chrome</div>
            <ToggleRow
              label="Right sidebar"
              hint="Inspector with selected-node details"
              value={visual.showInspector}
              onChange={set('showInspector')}
            />
            <ToggleRow
              label="Minimap"
              value={visual.showMinimap}
              onChange={set('showMinimap')}
            />
            <ToggleRow
              label="Background grid"
              value={visual.showGrid}
              onChange={set('showGrid')}
            />
            <ToggleRow
              label="Zoom / LOD pill"
              value={visual.showZoomPill}
              onChange={set('showZoomPill')}
            />
            <ToggleRow
              label="Node header toolbar"
              hint="Pin / hide / open buttons on nodes"
              value={visual.showNodeToolbar}
              onChange={set('showNodeToolbar')}
            />
          </section>

          <section className="cg-settings-section">
            <div className="cg-section-title">Typography</div>
            <SliderRow
              label="Node title size"
              value={visual.titleFontSize}
              min={8}
              max={22}
              step={1}
              onChange={set('titleFontSize')}
            />
            <SliderRow
              label="Symbol label size"
              value={visual.symbolFontSize}
              min={6}
              max={18}
              step={1}
              onChange={set('symbolFontSize')}
            />
            <div className="cg-settings-note">
              Text never grows past its max on-screen size while zooming in — extra space shows
              longer names instead.
            </div>
          </section>

          <section className="cg-settings-section">
            <div className="cg-section-title">Wires & Borders</div>
            <SliderRow
              label="Connection width"
              value={visual.edgeWidth}
              min={0.5}
              max={6}
              step={0.25}
              onChange={set('edgeWidth')}
            />
            <SliderRow
              label="Connection opacity"
              value={visual.edgeOpacity}
              min={0.1}
              max={1}
              step={0.05}
              suffix=""
              onChange={set('edgeOpacity')}
            />
            <SliderRow
              label="Border thickness"
              value={visual.borderScale}
              min={0.5}
              max={3}
              step={0.05}
              suffix="×"
              onChange={set('borderScale')}
            />
            <SliderRow
              label="Symbol tile radius"
              value={visual.tileRadius}
              min={0}
              max={12}
              step={1}
              onChange={set('tileRadius')}
            />
            <SliderRow
              label="Symbol tile padding"
              value={visual.tilePadding}
              min={0}
              max={10}
              step={1}
              onChange={set('tilePadding')}
            />
          </section>

          <section className="cg-settings-section">
            <div className="cg-section-title">Colors</div>
            {COLOR_ROWS.map((row) => (
              <ColorRow
                key={row.key}
                label={row.label}
                cssVar={row.cssVar}
                value={String(visual[row.key] ?? '')}
                onChange={(v) => updateVisualSettings({ [row.key]: v } as Partial<VisualSettings>)}
              />
            ))}
            <div className="cg-settings-note">
              “Theme” clears a custom color so it follows your active VS Code theme.
            </div>
          </section>
        </div>

        <div className="cg-modal-footer">
          <span className="cg-settings-note">
            Defaults: accent from theme · {DEFAULT_VISUAL_SETTINGS.titleFontSize}px titles ·{' '}
            {DEFAULT_VISUAL_SETTINGS.symbolFontSize}px symbols
          </span>
          <button
            className="cg-btn primary"
            onClick={() => setSettingsOpen(false)}
            title="Close settings"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
});

SettingsModal.displayName = 'SettingsModal';
