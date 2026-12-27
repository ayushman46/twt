/**
 * Lightweight single-series column chart (replaces recharts for the one chart
 * we draw). One series, one colour: thin neutral columns, the one the headline
 * talks about (`peak`) and the hovered/focused one in the accent, and a period
 * still in progress drawn as a dashed outline (it will grow, so it must not read
 * as a drop). Up to 14 columns carry their own value and need no scale; more get a
 * recessive hairline grid and compact y ticks. Sparse x labels, a per-column tooltip, and a band-wide hit target larger than the mark.
 * With an axis the chart is one Tab stop: arrow keys, Home and End walk the
 * columns, Escape hides the tooltip.
 *
 * Reuse it for any per-period count. Wrapped uses the bare form: `axis={false}`
 * (no y scale or grid: the story states the numbers), `peak` for the one column
 * the slide talks about, `height="fill"` to take the height of its container,
 * and `grow` for the entrance.
 */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '@/i18n';
import { fmtCompact, fmtNumber } from '@/lib/format';

export interface ColumnDatum {
  key: string;
  label: string;
  full: string;
  value: number;
  /** The period has not ended yet (this week / this month): drawn as an outline, tooltip says "so far". */
  partial?: boolean;
}

/** Up to this many columns, each has room for its value above it. */
const VALUES_MAX = 14;

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= Math.max(1, raw)) ?? Math.max(1, pow * 10);
  const top = Math.ceil(max / step) * step;
  // Counts are whole: no "0.5 posts" line.
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** Column geometry: width is 56% of the band, capped at 24px (`max`); rounded data end on the top. */
export function columnWidth(band: number, max = 24): number {
  return Math.max(2, Math.min(max, band * 0.56));
}

/** About how wide a label is at 11px. Vowel signs sit on their letter and take no room of their own. */
const textWidth = (s: string) => [...s.replace(/\p{M}/gu, '')].length * 7;

/** Entrance for `grow`: columns rise from the baseline (skipped with reduced motion by the global rule). */
const GROW = '@keyframes cc-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}';

function columnPath(x0: number, y0: number, w: number, h: number): string {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x0},${y0}V${y0 - h + r}Q${x0},${y0 - h} ${x0 + r},${y0 - h}H${x0 + w - r}Q${x0 + w},${y0 - h} ${x0 + w},${y0 - h + r}V${y0}Z`;
}

export interface ColumnChartProps {
  data: ColumnDatum[];
  /** Pixels, or "fill" to take the height of the parent (which must have one). */
  height?: number | 'fill';
  /** Already translated; replaces the default "{count} saved" wording. */
  unit?: string;
  /** State the numbers (default): on the columns themselves, or as a y scale when there are too many. Without it the columns use the full width. */
  axis?: boolean;
  /** Index of the column to draw in the accent (the busiest month, the peak hour). Its label is emphasised. */
  peak?: number;
  /** Which columns get an x label (default: as many as fit). */
  tick?: (index: number) => boolean;
  /** Accessible name of the whole chart (default: "Posts saved over time"). */
  label?: string;
  /** Columns grow from the baseline when the chart appears. */
  grow?: boolean;
}

export function ColumnChart({ data, height: heightProp = 240, unit, axis = true, peak, tick, label, grow }: ColumnChartProps) {
  const t = useT();
  const amount = (v: number) => (unit ? `${fmtNumber(v)} ${unit}` : t('chart.saved', { count: fmtNumber(v) }));
  const period = (d: ColumnDatum) => (d.partial ? t('chart.soFar', { period: d.full }) : d.full);
  const ref = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState(0);
  const fill = heightProp === 'fill';
  const height = fill ? measured : heightProp;
  const [tipW, setTipW] = useState(150);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setWidth(el.clientWidth);
      setMeasured(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (hover !== null && tipRef.current) setTipW(tipRef.current.offsetWidth);
  }, [hover]);

  const values = axis && data.length <= VALUES_MAX;
  const scale = axis && !values;
  const left = scale ? 36 : 0;
  const right = scale ? 4 : 0;
  const bottom = 22;
  const top = values ? 20 : axis ? 8 : 2;
  const plotW = Math.max(0, width - left - right);
  const plotH = Math.max(0, height - top - bottom);
  const ticks = useMemo(() => niceTicks(Math.max(0, ...data.map((d) => d.value))), [data]);
  // Without a scale the tallest column takes the full height.
  const yMax = (scale ? ticks[ticks.length - 1] : Math.max(0, ...data.map((d) => d.value))) || 1;
  const band = data.length ? plotW / data.length : 0;
  // Bare charts are small multiples: wider columns (the gap is the separator), still capped.
  const barW = axis ? columnWidth(band, data.length <= VALUES_MAX ? 48 : 24) : Math.max(2, Math.min(56, band - Math.max(2, Math.min(8, band * 0.18))));
  const labelEvery = Math.max(1, Math.ceil(64 / Math.max(band, 1)));
  const y = (v: number) => top + plotH - (v / yMax) * plotH;
  const baseline = top + plotH;

  const hovered = hover !== null ? data[hover] : undefined;

  // Wrapped's bare charts keep a stop per column: there the arrow keys turn the slides.
  const [stop, setStop] = useState(data.length - 1);
  const tabStop = Math.max(0, Math.min(stop, data.length - 1));
  const onKeyDown = (e: KeyboardEvent<SVGRectElement>, i: number) => {
    if (e.key === 'Escape' && hover !== null) {
      setHover(null);
      return;
    }
    if (!axis || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: data.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.currentTarget.ownerSVGElement?.querySelectorAll<SVGRectElement>('[data-col]')[Math.max(0, Math.min(to, data.length - 1))]?.focus();
  };

  return (
    <div ref={ref} className={fill ? 'relative h-full' : 'relative'} style={fill ? undefined : { height }}>
      {grow ? <style>{GROW}</style> : null}
      {width && height ? (
        <svg width={width} height={height} role={axis ? 'group' : 'img'} aria-label={label ?? t('chart.aria')} className="block overflow-visible">
          {(scale ? ticks : []).map((tick) => (
            <g key={tick}>
              {tick > 0 ? <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" strokeWidth={1} shapeRendering="crispEdges" /> : null}
              <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)" className="tabular-nums forced-colors:fill-[CanvasText]">
                {fmtCompact(tick)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = left + band * i + band / 2;
            const h = Math.max(0, baseline - y(d.value));
            const on = hover === i;
            const isPeak = peak === i;
            const showLabel = tick ? tick(i) : i % labelEvery === 0;
            // A label wider than its band ("12 AM" under an hour) is kept inside the chart at both ends; one that fits ("M") stands under its column.
            const edge = !scale && textWidth(d.label) > band ? (i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle') : 'middle';
            const growStyle = grow ? { animation: `cc-grow .7s cubic-bezier(.16,1,.3,1) ${Math.round(120 + i * Math.min(50, 500 / data.length))}ms both`, transformBox: 'fill-box' as const, transformOrigin: 'bottom' } : undefined;
            // The outline is drawn inside the column so the partial bar keeps the same footprint.
            const path = d.partial ? columnPath(cx - barW / 2 + 0.5, baseline, barW - 1, Math.max(0, h - 0.5)) : columnPath(cx - barW / 2, baseline, barW, h);
            return (
              <g key={d.key}>
                {/* Hover band: a neutral wash behind the column, not a second accent. */}
                {on ? <rect x={left + band * i} y={values ? 0 : top} width={band} height={values ? baseline : plotH} fill="var(--hover)" /> : null}
                {path ? (
                  d.partial ? (
                    <path
                      d={path}
                      fill={on ? 'var(--accent)' : isPeak ? 'var(--accent-soft)' : 'var(--hover)'}
                      stroke={on || isPeak ? 'var(--accent)' : 'var(--muted)'}
                      strokeWidth={1}
                      strokeDasharray="3 2"
                      className="transition-[fill] duration-150 forced-colors:fill-[Canvas] forced-colors:stroke-[CanvasText]"
                    />
                  ) : (
                    <path d={path} style={growStyle} className={`fill-current transition-colors duration-150 ${isPeak ? 'forced-colors:fill-[Highlight]' : 'forced-colors:fill-[CanvasText]'} ${on || isPeak ? 'text-accent' : 'text-fg/[0.22]'}`} />
                  )
                ) : null}
                {values ? (
                  <text x={cx} y={baseline - h - 6} textAnchor="middle" fontSize={11} fill={on || isPeak ? 'var(--fg)' : 'var(--muted)'} className="tabular-nums forced-colors:fill-[CanvasText]">
                    {fmtCompact(d.value)}
                  </text>
                ) : null}
                {showLabel ? (
                  <text
                    x={edge === 'start' ? left + band * i : edge === 'end' ? left + band * (i + 1) : cx}
                    y={height - 6}
                    textAnchor={edge}
                    fontSize={11}
                    fontWeight={isPeak ? 500 : undefined}
                    fill={isPeak ? 'var(--fg)' : 'var(--muted)'}
                    className="forced-colors:fill-[CanvasText]"
                  >
                    {d.label}
                  </text>
                ) : null}
                {/* Hit target: the whole band, larger than the mark. */}
                <rect
                  x={left + band * i}
                  y={values ? 0 : top}
                  width={band}
                  height={values ? baseline : plotH}
                  fill="transparent"
                  data-col
                  tabIndex={!axis || i === tabStop ? 0 : -1}
                  role="img"
                  aria-label={`${period(d)}: ${amount(d.value)}`}
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover((h0) => (h0 === i ? null : h0))}
                  onFocus={() => {
                    setHover(i);
                    setStop(i);
                  }}
                  onKeyDown={(e) => onKeyDown(e, i)}
                  onBlur={() => setHover(null)}
                  className="outline-none focus-visible:stroke-accent focus-visible:[stroke-width:2]"
                />
              </g>
            );
          })}
          <line x1={left} x2={width - right} y1={baseline} y2={baseline} stroke="var(--line-strong)" strokeWidth={1} shapeRendering="crispEdges" className="forced-colors:stroke-[CanvasText]" />
        </svg>
      ) : null}
      {hovered && hover !== null ? (
        <div
          ref={tipRef}
          className="pointer-events-none absolute z-10 rounded-lg border border-line bg-panel px-3 py-2 whitespace-nowrap shadow-pop"
          style={{ left: Math.min(Math.max(left + band * hover + band / 2 - tipW / 2, 0), Math.max(0, width - tipW)), top: 0 }}
        >
          <div className="text-[14px] font-semibold text-fg tabular-nums">{amount(hovered.value)}</div>
          <div className="text-[12px] text-muted">{period(hovered)}</div>
        </div>
      ) : null}
    </div>
  );
}
