import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  type ChartData,
  type ChartOptions,
  type ScriptableContext,
} from 'chart.js';

// Area fill under the sparkline needs Filler; LineController is required for the Line chart type.
ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, LineController, Filler);

const SPARKLINE_LINE = '#6366f1';
const SPARKLINE_FILL_TOP = 'rgba(99, 102, 241, 0.6)';
const SPARKLINE_FILL_BOTTOM = 'rgba(99, 102, 241, 0.06)';
/** Canvas stroke matches the previous 1.5px SVG sparkline. */
const SPARKLINE_BORDER_WIDTH = 1.5;
/** Hover marker matches the previous 2.5px SVG point. */
const SPARKLINE_HOVER_RADIUS = 2.5;
/** Keeps the hover marker from clipping at the chart edge. */
const SPARKLINE_LAYOUT_PADDING = 4;

/** Chart.js hover can arrive as a mouse event or a touch event on mobile cards. */
export function sparklinePointerClient(native: Event | null): { clientX: number; clientY: number } | null {
  if (native instanceof MouseEvent) return { clientX: native.clientX, clientY: native.clientY };
  if (typeof TouchEvent !== 'undefined' && native instanceof TouchEvent) {
    const touch = native.touches[0] ?? native.changedTouches[0];
    if (touch == null) return null;
    return { clientX: touch.clientX, clientY: touch.clientY };
  }
  return null;
}

export function sparklineFillGradient(context: ScriptableContext<'line'>): string | CanvasGradient {
  const { ctx, chartArea } = context.chart;
  // Chart.js asks for the fill before layout; fall back until the plot area exists.
  if (chartArea == null) return SPARKLINE_FILL_BOTTOM;
  const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
  gradient.addColorStop(0, SPARKLINE_FILL_TOP);
  gradient.addColorStop(1, SPARKLINE_FILL_BOTTOM);
  return gradient;
}

export function agentLibrarySparklineData({
  points,
}: {
  points: readonly { timestamp: string; value: number }[];
}): ChartData<'line'> {
  return {
    labels: points.map(point => point.timestamp),
    datasets: [
      {
        data: points.map(point => point.value),
        borderColor: SPARKLINE_LINE,
        backgroundColor: sparklineFillGradient,
        borderWidth: SPARKLINE_BORDER_WIDTH,
        fill: true,
        pointRadius: 0,
        pointHoverBackgroundColor: SPARKLINE_LINE,
        pointHoverBorderWidth: 0,
        pointHoverRadius: SPARKLINE_HOVER_RADIUS,
        // Daily counts jump from quiet days to spikes; monotone keeps the curve inside those samples.
        cubicInterpolationMode: 'monotone',
        tension: 0.3,
      },
    ],
  };
}

export function agentLibrarySparklineOptions({
  maxYValue,
  onHover,
}: {
  maxYValue: number;
  onHover: NonNullable<ChartOptions<'line'>['onHover']>;
}): ChartOptions<'line'> {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    clip: false,
    interaction: {
      intersect: false,
      mode: 'index',
    },
    layout: {
      padding: SPARKLINE_LAYOUT_PADDING,
    },
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false },
    },
    scales: {
      x: { display: false },
      y: {
        beginAtZero: true,
        display: false,
        max: maxYValue || undefined,
      },
    },
    onHover,
  };
}
