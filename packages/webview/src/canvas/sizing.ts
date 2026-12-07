import type {
  DirectoryNodeIR,
  FileDiffSummary,
  FileNodeIR,
  LanguageId,
  SizeMetric,
  SymbolKind,
} from '@codegraph/shared';

export function getFileMetricValue(
  file: FileNodeIR,
  metric: SizeMetric,
  diff?: FileDiffSummary
): number {
  switch (metric) {
    case 'loc':
      return file.metrics.loc;
    case 'symbolCount':
      return file.metrics.symbolCount;
    case 'degree':
      return file.metrics.inDegree + file.metrics.outDegree;
    case 'churn':
      return diff ? diff.linesAdded + diff.linesRemoved : 0;
  }
}

export function getDirMetricValue(dir: DirectoryNodeIR, metric: SizeMetric): number {
  switch (metric) {
    case 'loc':
      return dir.aggregatedMetrics.loc;
    case 'symbolCount':
      return dir.aggregatedMetrics.symbolCount;
    case 'degree':
      return dir.aggregatedMetrics.inDegree + dir.aggregatedMetrics.outDegree;
    case 'churn':
      return dir.fileCount;
  }
}

const ASPECT_RATIO = 1.38;
const FILE_MIN_W = 148;
const FILE_MIN_H = 92;
const FILE_MAX_W = 680;
const FILE_MAX_H = 480;
const PIXELS_PER_LOC = 340; // Linear area proportionality: 100 LOC -> ~34,000 px^2 (~216x157), 500 LOC -> ~170,000 px^2 (~484x351)

/**
 * True linear area proportionality (area ∝ LOC) with readable min floor and soft upper cap.
 * Node physical size remains stable across zoom levels so zooming never causes layout jumps.
 */
export function computeProportionalFileSize(
  loc: number,
  metric: SizeMetric = 'loc',
  metricValue: number = loc
): { width: number; height: number; ratio: number; capped: boolean } {
  // Primary mode is direct linear area ∝ LOC; if user switches metric, scale proportionally to that metric
  const effectiveArea =
    metric === 'loc'
      ? Math.max(1, loc) * PIXELS_PER_LOC
      : metric === 'symbolCount'
        ? Math.max(1, metricValue) * 4200
        : metric === 'degree'
          ? Math.max(1, metricValue) * 6500
          : Math.max(1, metricValue) * 900;

  const rawW = Math.sqrt(effectiveArea * ASPECT_RATIO);
  const rawH = Math.sqrt(effectiveArea / ASPECT_RATIO);

  const capped = rawW > FILE_MAX_W || rawH > FILE_MAX_H;
  const width = Math.round(Math.max(FILE_MIN_W, Math.min(FILE_MAX_W, rawW)));
  const height = Math.round(Math.max(FILE_MIN_H, Math.min(FILE_MAX_H, rawH)));
  const ratio = Math.min(1, (width * height) / (FILE_MAX_W * FILE_MAX_H));

  return { width, height, ratio, capped };
}

/**
 * Linear area proportionality for collapsed directory modules (scaled for multi-file rollups).
 */
export function computeProportionalDirSize(
  totalLoc: number
): { width: number; height: number; ratio: number; capped: boolean } {
  const DIR_MIN_W = 190;
  const DIR_MIN_H = 120;
  const DIR_MAX_W = 620;
  const DIR_MAX_H = 440;
  const DIR_PX_PER_LOC = 95;

  const area = Math.max(1, totalLoc) * DIR_PX_PER_LOC;
  const rawW = Math.sqrt(area * ASPECT_RATIO);
  const rawH = Math.sqrt(area / ASPECT_RATIO);
  const capped = rawW > DIR_MAX_W || rawH > DIR_MAX_H;
  const width = Math.round(Math.max(DIR_MIN_W, Math.min(DIR_MAX_W, rawW)));
  const height = Math.round(Math.max(DIR_MIN_H, Math.min(DIR_MAX_H, rawH)));
  const ratio = Math.min(1, (width * height) / (DIR_MAX_W * DIR_MAX_H));
  return { width, height, ratio, capped };
}

export function languageColor(lang: LanguageId): string {
  switch (lang) {
    case 'typescript':
      return '#3178c6';
    case 'javascript':
      return '#eab308';
    case 'python':
      return '#3b82f6';
    case 'c':
    case 'cpp':
      return '#a855f7';
  }
}

export function symbolKindColor(kind: SymbolKind | 'top-level' | 'file'): string {
  switch (kind) {
    case 'class':
    case 'struct':
      return '#6366f1'; // indigo
    case 'function':
    case 'method':
      return '#0ea5e9'; // sky
    case 'interface':
    case 'type':
      return '#14b8a6'; // teal
    case 'namespace':
      return '#a855f7'; // purple
    case 'variable':
      return '#64748b'; // slate
    case 'file':
      return '#3b82f6';
    case 'top-level':
    default:
      return '#475569'; // muted slate
  }
}
