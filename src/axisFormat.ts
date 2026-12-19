import type { Chart, TickMarkType } from 'openalgo-charts';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const AXIS_FONT = '11px system-ui, sans-serif';
const AXIS_LABEL_MIN_WIDTH = 84;
const DAY_SECONDS = 86_400;

type AxisContext = {
  chart: Chart;
  interval: string;
};

type CalendarParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
};

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function readParts(formatter: Intl.DateTimeFormat, utcSeconds: number): CalendarParts {
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(utcSeconds * 1000))) {
    values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
    weekday: values.weekday ?? '',
  };
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

let measureContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext === undefined) {
    measureContext =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  return measureContext;
}

/**
 * The time axis gives every calendar boundary its own label and then packs
 * them at the width of the text. On daily data every bar is a boundary, so a
 * wide axis ends up with a label every ~42px. Pad the text to the axis's own
 * ~80px tick rhythm so the collision pass keeps a readable number of labels.
 */
function padAxisLabel(text: string): string {
  const context = getMeasureContext();
  if (!context) return text;
  context.font = AXIS_FONT;
  let padded = text;
  for (let guard = 0; guard < 80; guard += 1) {
    if (context.measureText(padded).width >= AXIS_LABEL_MIN_WIDTH) break;
    padded = ` ${padded} `;
  }
  return padded;
}

function intervalUnit(interval: string): string | null {
  const match = /^\d+([mhdw])$/i.exec(interval);
  return match ? match[1].toLowerCase() : null;
}

function visibleSpanDays(chart: Chart): number {
  const range = chart.getVisibleLogicalRange();
  const lastIndex = chart.dataLayer.baseIndex;
  if (lastIndex < 0) return 0;
  const from = Math.max(0, Math.floor(range.from));
  const to = Math.min(lastIndex, Math.ceil(range.to));
  if (to < from) return 0;
  const start = chart.dataLayer.indexToTime(from);
  const end = chart.dataLayer.indexToTime(to);
  if (start === undefined || end === undefined) return 0;
  return (end - start) / DAY_SECONDS;
}

/** Prices read to the paisa, the way the NSE quotes them. */
export function formatAxisPrice(price: number): string {
  return price.toFixed(2);
}

/**
 * TradingView-style axis labels: clock readings inside a session, dates at
 * day boundaries, and month/year anchors when the view spans a long history.
 * The chart's own zone decides the calendar day.
 */
export function createAxisTimeFormatter(getContext: () => AxisContext) {
  return (utcSeconds: number, tickMark?: TickMarkType): string => {
    const { chart, interval } = getContext();
    const parts = readParts(partsFormatter(chart.timezone()), utcSeconds);
    const month = MONTHS[parts.month - 1];
    const shortYear = String(parts.year).slice(-2);
    const clock =
      parts.hour || parts.minute || parts.second
        ? ` ${pad2(parts.hour)}:${pad2(parts.minute)}${
            parts.second ? `:${pad2(parts.second)}` : ''
          }`
        : '';
    const full = `${parts.weekday} ${parts.day} ${month} '${shortYear}${clock}`;

    // No tick class is the crosshair/date pill, which wants the full reading.
    if (tickMark === undefined) return full;

    const unit = intervalUnit(interval);
    if (unit === 'm' || unit === 'h') {
      switch (tickMark) {
        case 'year':
          return String(parts.year);
        case 'month':
          return month;
        case 'day':
          return `${parts.day} ${month}`;
        case 'time':
          return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
        case 'timeWithSeconds':
          return `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
        default:
          return '';
      }
    }

    const withYear = visibleSpanDays(chart) > 365;
    switch (tickMark) {
      case 'year':
        return padAxisLabel(String(parts.year));
      case 'month':
        return padAxisLabel(withYear ? `${month} '${shortYear}` : month);
      case 'day':
        return padAxisLabel(`${parts.day} ${month}${withYear ? ` '${shortYear}` : ''}`);
      case 'time':
        return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
      default:
        return '';
    }
  };
}
