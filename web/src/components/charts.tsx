import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input, Tabs } from "./ui";

export type RangeKey = "24h" | "7d" | "30d" | "custom";
export interface Range {
  from: number;
  to: number;
  key: RangeKey;
}

const DAY = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const toInput = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function makeRange(key: RangeKey, custom?: { from: number; to: number }): Range {
  const now = Date.now();
  if (key === "24h") return { key, from: now - DAY, to: now };
  if (key === "30d") return { key, from: startOfDay(now - 29 * DAY), to: now };
  if (key === "custom" && custom) return { key, ...custom };
  return { key: "7d", from: startOfDay(now - 6 * DAY), to: now };
}

export function useRange(initial: RangeKey = "7d") {
  const [key, setKey] = useState<RangeKey>(initial);
  const [custom, setCustom] = useState({ from: startOfDay(Date.now() - 13 * DAY), to: Date.now() });
  // Round "now" to the minute so the query key is stable between renders.
  const range = useMemo(() => makeRange(key, custom), [key, custom, Math.floor(Date.now() / 60_000)]);
  return { range, key, setKey, custom, setCustom };
}

export function RangePicker({ state }: { state: ReturnType<typeof useRange> }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tabs
        value={state.key}
        onChange={state.setKey}
        items={[
          { value: "24h", label: "24 h" },
          { value: "7d", label: "7 dní" },
          { value: "30d", label: "30 dní" },
          { value: "custom", label: "Vlastní" },
        ]}
      />
      {state.key === "custom" && (
        <div className="flex items-center gap-1.5">
          <Input type="date" className="h-8 w-[140px]" value={toInput(state.custom.from)} max={toInput(state.custom.to)} onChange={(e) => e.target.value && state.setCustom({ ...state.custom, from: new Date(e.target.value + "T00:00").getTime() })} />
          <span className="text-muted">–</span>
          <Input type="date" className="h-8 w-[140px]" value={toInput(state.custom.to)} min={toInput(state.custom.from)} onChange={(e) => e.target.value && state.setCustom({ ...state.custom, to: new Date(e.target.value + "T23:59:59").getTime() })} />
        </div>
      )}
    </div>
  );
}

/** Query string for /stats that also sends the browser's timezone offset (day buckets). */
export const rangeQuery = (r: Range) => `from=${r.from}&to=${r.to}&tz_offset=${-new Date().getTimezoneOffset()}`;

export interface SeriesRow {
  b: number;
  metric: string;
  v: number;
}

/** Turns sparse rows into a dense series (missing buckets = 0) so charts show real gaps. */
export function densify(rows: SeriesRow[], metrics: string[], from: number, to: number, bucket: "hour" | "day") {
  const size = bucket === "hour" ? 3_600_000 : DAY;
  const map = new Map<number, Record<string, number>>();
  for (const r of rows) {
    const m = map.get(r.b) ?? {};
    m[r.metric] = (m[r.metric] ?? 0) + r.v;
    map.set(r.b, m);
  }
  const off = -new Date().getTimezoneOffset() * 60_000;
  const first = bucket === "hour" ? from - (from % size) : Math.floor((from + off) / size) * size - off;
  const out: Record<string, number>[] = [];
  for (let b = first; b < to; b += size) {
    const row: Record<string, number> = { b };
    for (const m of metrics) row[m] = map.get(b)?.[m] ?? 0;
    out.push(row);
  }
  return out;
}

const fmtTick = (bucket: "hour" | "day") => (t: number) =>
  bucket === "hour" ? new Date(t).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }) : new Date(t).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });

const tooltipStyle = {
  contentStyle: { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, fontSize: 12, boxShadow: "var(--shadow)" },
  labelStyle: { color: "var(--muted)", marginBottom: 4 },
  itemStyle: { padding: 0 },
};

export function TimeChart({
  data,
  series,
  bucket,
  type = "area",
  height = 260,
}: {
  data: Record<string, number>[];
  series: { key: string; label: string; color: string }[];
  bucket: "hour" | "day";
  type?: "area" | "bar";
  height?: number;
}) {
  const label = (t: number) => (bucket === "hour" ? new Date(t).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : new Date(t).toLocaleDateString("cs-CZ"));
  const axis = { stroke: "var(--muted)", fontSize: 11, tickLine: false, axisLine: false } as const;
  return (
    <ResponsiveContainer width="100%" height={height}>
      {type === "bar" ? (
        <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="b" tickFormatter={fmtTick(bucket)} {...axis} minTickGap={24} />
          <YAxis allowDecimals={false} {...axis} />
          <Tooltip {...tooltipStyle} labelFormatter={label} cursor={{ fill: "var(--surface-3)" }} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--fg-2)" }} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} stackId="a" maxBarSize={28} />
          ))}
        </BarChart>
      ) : (
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.28} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="b" tickFormatter={fmtTick(bucket)} {...axis} minTickGap={24} />
          <YAxis allowDecimals={false} {...axis} />
          <Tooltip {...tooltipStyle} labelFormatter={label} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--fg-2)" }} />
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} fill={`url(#g-${s.key})`} />
          ))}
        </AreaChart>
      )}
    </ResponsiveContainer>
  );
}
