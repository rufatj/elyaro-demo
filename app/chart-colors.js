/* Qrafik rəngləri: tək mənbə web/theme.css (--chart-*). Canvas qrafikləri (əsas tətbiq və 3D əkiz) buradan oxuyur. */
export const CHART_LINE_WIDTH = 2.5;
export const CHART_FONT = '"Inter", "Segoe UI", system-ui, sans-serif';
export const CHART_TICK_SIZE = 13;
export const CHART_DASH = [7, 5];

export function chartColors(root = document.documentElement) {
  const styles = getComputedStyle(root);
  const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  return {
    surface: read('--chart-surface', '#FFFFFF'),
    actual: read('--chart-actual', '#0B1F2A'),
    forecast: read('--chart-forecast', '#0052CC'),
    anomaly: read('--chart-anomaly', '#C81E1E'),
    anomalyFill: read('--chart-anomaly-fill', 'rgba(200, 30, 30, 0.28)'),
    anomalyBand: read('--chart-anomaly-band', 'rgba(200, 30, 30, 0.08)'),
    temperature: read('--chart-temperature', '#6D28D9'),
    target: read('--chart-forecast', '#0052CC'),
    grid: read('--chart-grid', '#CBD5E1'),
    text: read('--chart-text', '#334155'),
  };
}
