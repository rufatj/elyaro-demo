/* Qrafiklər (Chart.js). Rənglər theme.css --chart-* tokenlərindən (chart-colors.js): faktiki = navy bütöv xətt,
   normal / ML proqnozu = tünd göy qırıq xətt, israf = danger-600. Bir qrafikdə yalnız bir y-şkala; temperatur ayrıca qrafikdədir. */
import { chartColors, CHART_LINE_WIDTH, CHART_DASH, CHART_FONT, CHART_TICK_SIZE } from './chart-colors.js';

const COLORS = {};
function cssVariable(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
export function refreshChartColors() {
  const palette = chartColors();
  Object.assign(COLORS, {
    actual: palette.actual, normal: palette.forecast, target: palette.forecast, emptyBuilding: cssVariable('--color-normal-600') || '#0E7A52',
    band: palette.anomalyBand, bandBorder: palette.anomaly, bandSelected: palette.anomalyFill, anomaly: palette.anomaly, anomalyFill: palette.anomalyFill,
    grid: palette.grid, text: palette.text, temperature: palette.temperature,
    tooltipBackground: cssVariable('--tooltip-bg'), tooltipBorder: cssVariable('--border'), tooltipText: cssVariable('--text-primary'), label: palette.anomaly
  });
}
refreshChartColors();

const charts = {};

function baseOptions(yTitle) {
  refreshChartColors();
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: COLORS.tooltipBackground, borderColor: COLORS.tooltipBorder, borderWidth: 1, titleColor: COLORS.tooltipText, bodyColor: COLORS.tooltipText, padding: 10,
        callbacks: { label: (context) => ' ' + context.dataset.label + ': ' + Number(context.parsed.y).toFixed(1).replace('.', ',') },
      },
    },
    scales: {
      x: { ticks: { color: COLORS.text, font: { family: CHART_FONT, size: CHART_TICK_SIZE }, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }, grid: { display: false }, border: { color: COLORS.grid } },
      y: { ticks: { color: COLORS.text, font: { family: CHART_FONT, size: CHART_TICK_SIZE } }, grid: { color: COLORS.grid }, border: { display: false }, title: { display: true, text: yTitle, color: COLORS.text, font: { family: CHART_FONT, size: CHART_TICK_SIZE } } },
    },
    elements: { point: { radius: 0, hoverRadius: 5 }, line: { borderWidth: CHART_LINE_WIDTH, tension: 0 } },
  };
}

/* Anomaliya zolaqları: [{startIndex, endIndex, label, selected, id}] */
const bandPlugin = {
  id: 'anomalyBands',
  beforeDatasetsDraw(chart) {
    const bands = chart.$anomalyBands || chart.options.plugins.anomalyBands?.bands || [];
    const { ctx, chartArea, scales } = chart;
    if (!chartArea) { return; }
    ctx.save();
    const labelPositions = [];
    for (const band of bands) {
      const left = scales.x.getPixelForValue(band.startIndex) - (band.halfStep ? halfStep(scales.x) : 0);
      const right = scales.x.getPixelForValue(band.endIndex) + (band.halfStep ? halfStep(scales.x) : 0);
      ctx.fillStyle = band.selected ? COLORS.bandSelected : COLORS.band;
      ctx.fillRect(left, chartArea.top, Math.max(2, right - left), chartArea.bottom - chartArea.top);
      ctx.strokeStyle = COLORS.bandBorder;
      ctx.globalAlpha = band.selected ? 1 : 0.55;
      ctx.lineWidth = band.selected ? 2 : 1;
      ctx.strokeRect(left, chartArea.top, Math.max(2, right - left), chartArea.bottom - chartArea.top);
      ctx.globalAlpha = 1;
      /* Yuxarıda 4 px qırmızı işarə: zolaq açıq olsa da dövr aydın görünsün */
      ctx.fillStyle = COLORS.anomaly;
      ctx.fillRect(left, chartArea.top, Math.max(2, right - left), 4);
      if (band.label) {
        ctx.fillStyle = COLORS.label;
        ctx.font = `600 ${CHART_TICK_SIZE}px ${CHART_FONT}`;
        let labelY = chartArea.top + 19;
        while (labelPositions.some((position) => Math.abs(position.x - left) < 40 && position.y === labelY)) { labelY += 16; }
        labelPositions.push({ x: left, y: labelY });
        ctx.fillText(band.label, left + 3, labelY);
      }
    }
    ctx.restore();
  },
};
function halfStep(scale) {
  const count = scale.ticks.length > 1 ? (scale.max - scale.min) : 1;
  return count > 0 ? (scale.right - scale.left) / (count + 1) / 2 : 0;
}

function replaceChart(canvasId, config) {
  if (charts[canvasId]) { charts[canvasId].destroy(); }
  charts[canvasId] = new Chart(document.getElementById(canvasId), config);
  return charts[canvasId];
}

export function renderDailyCharts(result, onFindingClick) {
  const daily = result.daily;
  const indexOfDate = Object.fromEntries(daily.date.map((date, index) => [date, index]));
  const periodFindings = result.findings.filter((finding) => finding.kind !== 'recurring');
  const bands = periodFindings.map((finding) => ({
    startIndex: indexOfDate[finding.start_date], endIndex: indexOfDate[finding.end_date], label: finding.identifier, id: finding.identifier, halfStep: true,
  })).filter((band) => band.startIndex !== undefined && band.endIndex !== undefined);

  const options = baseOptions('kVt·saat / gün');
  options.plugins.anomalyBands = { bands };
  options.plugins.tooltip.callbacks.afterBody = (items) => {
    const date = daily.date[items[0].dataIndex];
    const hits = periodFindings.filter((finding) => finding.start_date <= date && date <= finding.end_date);
    const working = daily.is_working_day[items[0].dataIndex] ? 'iş günü' : 'qeyri-iş günü';
    return [working, ...hits.map((finding) => finding.identifier + ': ' + finding.category_label)];
  };
  options.onClick = (event, elements, chart) => {
    const index = chart.scales.x.getValueForPixel(event.x);
    const date = daily.date[Math.round(index)];
    const hit = periodFindings.find((finding) => finding.start_date <= date && date <= finding.end_date);
    if (hit) { onFindingClick(hit.identifier); document.getElementById('detail-chart').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  };
  replaceChart('daily-chart', {
    type: 'line',
    data: {
      labels: daily.date,
      datasets: [
        { label: 'Faktiki', data: daily.actual, borderColor: COLORS.actual, backgroundColor: COLORS.actual },
        { label: 'Normal', data: daily.baseline, borderColor: COLORS.normal, backgroundColor: COLORS.normal, borderDash: CHART_DASH },
      ],
    },
    options,
    plugins: [bandPlugin],
  });

  const temperatureOptions = baseOptions('°C');
  temperatureOptions.plugins.anomalyBands = { bands };
  replaceChart('temperature-chart', {
    type: 'line',
    data: { labels: daily.date, datasets: [{ label: 'Orta temperatur, °C', data: daily.temperature, borderColor: COLORS.temperature, backgroundColor: COLORS.temperature }] },
    options: temperatureOptions,
    plugins: [bandPlugin],
  });
}

export function renderDetailChart(result, finding) {
  const hourly = result.hourly;
  const margin = 4;
  const start = new Date(finding.start_date + 'T00:00');
  const end = new Date(finding.end_date + 'T23:00');
  let windowStart = new Date(start.getTime() - margin * 86400000);
  let windowEnd = new Date(end.getTime() + margin * 86400000);
  const maximumDays = 35;
  if ((windowEnd - windowStart) / 86400000 > maximumDays) { windowEnd = new Date(windowStart.getTime() + maximumDays * 86400000); }
  const startText = toStamp(windowStart);
  const endText = toStamp(windowEnd);
  const indexes = [];
  for (let index = 0; index < hourly.timestamp.length; index += 1) {
    const stamp = hourly.timestamp[index];
    if (stamp >= startText && stamp <= endText) { indexes.push(index); }
  }
  const findingDates = new Set(finding.dates);
  const labels = indexes.map((index) => hourly.timestamp[index].slice(5));
  const bands = [];
  let currentStart = null;
  indexes.forEach((hourIndex, position) => {
    const active = finding.kind === 'all_day' ? findingDates.has(hourly.timestamp[hourIndex].slice(0, 10)) : (findingDates.has(hourly.timestamp[hourIndex].slice(0, 10)) && finding.segments.includes(hourly.segment[hourIndex]));
    if (active && currentStart === null) { currentStart = position; }
    if ((!active || position === indexes.length - 1) && currentStart !== null) {
      bands.push({ startIndex: currentStart, endIndex: active ? position : position - 1, halfStep: true });
      currentStart = null;
    }
  });
  const options = baseOptions('kVt·saat / saat');
  options.plugins.anomalyBands = { bands };
  options.scales.x.ticks.maxTicksLimit = 10;
  const datasets = [
    { label: 'Faktiki', data: indexes.map((index) => hourly.actual[index]), borderColor: COLORS.actual, backgroundColor: COLORS.actual },
    { label: 'Normal', data: indexes.map((index) => hourly.baseline[index]), borderColor: COLORS.normal, backgroundColor: COLORS.normal, borderDash: CHART_DASH },
  ];
  if (finding.kind === 'recurring' || indexes.some((index) => Math.abs(hourly.target[index] - hourly.baseline[index]) > 0.01)) {
    datasets.push({ label: 'Hədəf (boş bina)', data: indexes.map((index) => hourly.target[index]), borderColor: COLORS.emptyBuilding, backgroundColor: COLORS.emptyBuilding, borderDash: [2, 4], borderWidth: 2 });
  }
  replaceChart('detail-chart', { type: 'line', data: { labels, datasets }, options, plugins: [bandPlugin] });
  document.getElementById('detail-title').textContent = finding.identifier + ' · ' + finding.start_date + ' – ' + finding.end_date + ' · ' + finding.day_part + ' · ' + finding.category_label;
  document.getElementById('detail-caption').textContent = 'Göstərilən pəncərə: ' + startText.slice(0, 10) + ' – ' + endText.slice(0, 10) +
    (finding.kind === 'recurring' ? ' (təkrarlanan israf bütün dövr üzrədir; burada ilk həftələr göstərilir).' : '.') +
    ' Sübut: ' + finding.evidence;
}

function toStamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':00';
}

export function createStreamCharts() {
  const streamOptions = baseOptions('kVt·saat / saat');
  streamOptions.plugins.anomalyBands = { bands: [] };
  streamOptions.scales.x.ticks.maxTicksLimit = 8;
  const stream = replaceChart('stream-chart', {
    type: 'line',
    data: { labels: [], datasets: [
      { label: 'Faktiki', data: [], borderColor: COLORS.actual, backgroundColor: COLORS.actual },
      { label: 'Hədəf', data: [], borderColor: COLORS.target, backgroundColor: COLORS.target, borderDash: CHART_DASH },
    ] },
    options: streamOptions,
    plugins: [bandPlugin],
  });
  stream.$anomalyBands = [];
  const cusumOptions = baseOptions('CUSUM');
  cusumOptions.scales.x.ticks.display = false;
  const cusum = replaceChart('cusum-chart', {
    type: 'line',
    data: { labels: [], datasets: [
      { label: 'CUSUM yığımı', data: [], borderColor: COLORS.anomaly, backgroundColor: COLORS.anomalyFill, fill: true },
      { label: 'Xəbərdarlıq həddi', data: [], borderColor: COLORS.actual, borderDash: CHART_DASH, borderWidth: 2 },
    ] },
    options: cusumOptions,
  });
  return { stream, cusum };
}
