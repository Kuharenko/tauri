// Простий SVG-графік без сторонніх бібліотек.
// Точки поза нормою виділені; у кожної точки — смуга норми її власної лабораторії.
// Під графіком — смуги прийому ліків і події. Програма лише показує їх поруч.
import { useState } from "react";
import { fmtDate, toISODate } from "../util";

export interface ChartPoint {
  t: number;
  y: number;
  label: string; // підпис для підказки (оригінальне значення)
  out?: boolean;
  low?: number | null;
  high?: number | null;
}
export interface ChartSeries {
  name: string;
  color: string;
  points: ChartPoint[];
}
export interface ChartBand {
  label: string;
  from: number;
  to: number;
}
export interface ChartMarker {
  t: number;
  label: string;
}

export type Period = "1m" | "1y" | "5y" | "all";
export const PERIODS: [Period, string][] = [
  ["1m", "Місяць"],
  ["1y", "Рік"],
  ["5y", "5 років"],
  ["all", "Усе"],
];

export function periodStart(p: Period): number | null {
  const d = new Date();
  if (p === "1m") d.setMonth(d.getMonth() - 1);
  else if (p === "1y") d.setFullYear(d.getFullYear() - 1);
  else if (p === "5y") d.setFullYear(d.getFullYear() - 5);
  else return null;
  return d.getTime();
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="seg">
      {PERIODS.map(([p, l]) => (
        <button key={p} className={p === value ? "on" : ""} onClick={() => onChange(p)}>{l}</button>
      ))}
    </div>
  );
}

const W = 760, H = 240, PL = 52, PR = 16, PT = 14, PB = 28;

export function Chart(props: {
  series: ChartSeries[];
  period: Period;
  unit?: string;
  bands?: ChartBand[];
  markers?: ChartMarker[];
}) {
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const start = periodStart(props.period);
  const series = props.series.map((s) => ({ ...s, points: s.points.filter((p) => start == null || p.t >= start) }));
  const pts = series.flatMap((s) => s.points);
  if (!pts.length) return <div className="empty">Немає числових значень за вибраний період.</div>;

  const now = Date.now();
  let t0 = start ?? Math.min(...pts.map((p) => p.t));
  let t1 = start != null ? now : Math.max(...pts.map((p) => p.t));
  if (t1 - t0 < 86400000 * 2) { t0 -= 86400000 * 3; t1 += 86400000 * 3; }
  const ys = pts.flatMap((p) => [p.y, p.low, p.high].filter((v): v is number => v != null));
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.12 || Math.abs(y1) * 0.1 || 1;
  y0 -= pad; y1 += pad;

  const x = (t: number) => PL + ((t - t0) / (t1 - t0)) * (W - PL - PR);
  const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB);
  const ticksY = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);
  const ticksX = Array.from({ length: 5 }, (_, i) => t0 + ((t1 - t0) * i) / 4);
  const fmtY = (v: number) => (Math.abs(y1 - y0) < 10 ? v.toFixed(1) : v.toFixed(0));

  const bands = (props.bands ?? []).filter((b) => b.to >= t0 && b.from <= t1);
  const markers = (props.markers ?? []).filter((m) => m.t >= t0 && m.t <= t1);
  const laneH = 14;
  const extraH = bands.length * (laneH + 4) + (markers.length ? 22 : 0);

  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H + extraH}`} width="100%">
        {ticksY.map((v, i) => (
          <g key={i}>
            <line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} className="grid" />
            <text x={PL - 6} y={y(v) + 4} textAnchor="end" className="axis">{fmtY(v)}</text>
          </g>
        ))}
        {ticksX.map((t, i) => (
          <text key={i} x={x(t)} y={H - 8} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} className="axis">{fmtDate(toISODate(new Date(t)))}</text>
        ))}
        {props.unit && <text x={4} y={PT} className="axis">{props.unit}</text>}
        {series.map((s, si) => (
          <g key={si}>
            {s.points.map((p, i) =>
              p.low != null || p.high != null ? (
                <rect
                  key={"r" + i}
                  x={x(p.t) - 5}
                  width={10}
                  y={y(p.high ?? y1)}
                  height={Math.max(1, y(p.low ?? y0) - y(p.high ?? y1))}
                  className="norm-band"
                />
              ) : null,
            )}
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              points={s.points.map((p) => `${x(p.t)},${y(p.y)}`).join(" ")}
            />
            {s.points.map((p, i) => (
              <circle
                key={i}
                cx={x(p.t)}
                cy={y(p.y)}
                r={p.out ? 6 : 4.5}
                className={p.out ? "pt out" : "pt"}
                style={p.out ? undefined : { fill: s.color }}
                onMouseEnter={() =>
                  setHover({ x: x(p.t), y: y(p.y), text: `${s.name ? s.name + ": " : ""}${p.label} · ${fmtDate(toISODate(new Date(p.t)))}` })
                }
              />
            ))}
          </g>
        ))}
        {bands.map((b, i) => {
          const yy = H + 4 + i * (laneH + 4);
          const bx = x(Math.max(b.from, t0));
          const bw = Math.max(3, x(Math.min(b.to, t1)) - bx);
          return (
            <g key={"b" + i}>
              <rect x={bx} y={yy} width={bw} height={laneH} rx={3} className="med-band" />
              <text x={bx + 4} y={yy + 11} className="band-label">{b.label}</text>
            </g>
          );
        })}
        {markers.map((m, i) => {
          const yy = H + 4 + bands.length * (laneH + 4) + 8;
          return (
            <g key={"m" + i} onMouseEnter={() => setHover({ x: x(m.t), y: yy, text: `${fmtDate(toISODate(new Date(m.t)))}: ${m.label}` })}>
              <path d={`M${x(m.t)},${yy - 6} l6,6 l-6,6 l-6,-6 z`} className="marker" />
            </g>
          );
        })}
      </svg>
      {hover && (
        <div className="tip" style={{ left: `${(hover.x / W) * 100}%`, top: hover.y }}>{hover.text}</div>
      )}
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
    </div>
  );
}
