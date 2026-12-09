import React, { useMemo } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TelemetryPoint } from "../api/types";

interface TelemetryChartProps {
  points: TelemetryPoint[];
  height?: number;
}

const SERIES_COLORS = [
  "#dc2626",
  "#2563eb",
  "#d97706",
  "#0d9488",
  "#7c3aed",
];

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  points,
  height = 200,
}) => {
  const { rows, keys } = useMemo(() => {
    const keySet = new Set<string>();
    const formatted = points.map((pt, idx) => {
      const timeLabel = pt.ts
        ? new Date(pt.ts).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        : `#${idx + 1}`;
      const row: Record<string, string | number> = { time: timeLabel };
      Object.entries(pt.metrics || {}).forEach(([k, v]) => {
        if (typeof v === "number") {
          keySet.add(k);
          row[k] = Number(v.toFixed(2));
        }
      });
      return row;
    });
    return { rows: formatted, keys: Array.from(keySet).slice(0, 4) };
  }, [points]);

  if (rows.length === 0 || keys.length === 0) {
    return (
      <div
        style={{
          height,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--bg-subtle)",
          borderRadius: "var(--r-md)",
          border: "1px dashed var(--line)",
          color: "var(--text-muted)",
          fontSize: "var(--text-sm)",
        }}
      >
        No telemetry samples recorded yet.
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="time" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {keys.map((k, i) => (
            <Line
              key={k}
              type="monotone"
              dataKey={k}
              stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
              strokeWidth={2}
              dot={{ r: 2 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
