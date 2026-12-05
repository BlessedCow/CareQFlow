import { useMemo, useState } from "react";
import type { AuthRequest } from "../types/auth";
import { normalizeLoc, type NormalizedLoc } from "../utils/levelOfCare";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
} from "recharts";
import { format, parseISO } from "date-fns";

interface ChartProps {
  data: AuthRequest[];
  darkMode: boolean;
}

interface LOCChartProps extends ChartProps {
  onLocDoubleClick?: (loc: string) => void;
}

export function TrendChart({ data }: ChartProps) {
  const chartData = useMemo(() => {
    const countsByDate = data.reduce((acc, curr) => {
      const dateKey = format(curr.date, "yyyy-MM-dd");

      if (!acc[dateKey]) {
        acc[dateKey] = {
          date: dateKey,
          Approved: 0,
          Denied: 0,
          Pending: 0,
          Total: 0,
        };
      }

      if (curr.status === "Approved") {
        acc[dateKey].Approved += 1;
      } else if (curr.status === "Denied") {
        acc[dateKey].Denied += 1;
      } else if (curr.status === "Pending") {
        acc[dateKey].Pending += 1;
      }

      acc[dateKey].Total += 1;
      return acc;
    }, {} as Record<string, { date: string; Approved: number; Denied: number; Pending: number; Total: number }>);

    return Object.values(countsByDate).sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
  }, [data]);

  const textColor = "var(--cqf-text-secondary)";
  const gridColor = "var(--cqf-border)";

  if (chartData.length === 0) {
    return (
      <div className="h-80 w-full flex items-center justify-center">
        <p className="text-sm text-[color:var(--cqf-text-secondary)]">
          No authorization trend data available for the selected filters.
        </p>
      </div>
    );
  }

  return (
    <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={chartData}
          margin={{ top: 5, right: 20, bottom: 5, left: 0 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke={gridColor}
            vertical={false}
          />
          <XAxis
            dataKey="date"
            stroke={textColor}
            fontSize={12}
            tickFormatter={(val) => format(parseISO(val), "MMM d")}
            tickMargin={10}
            minTickGap={20}
          />
          <YAxis
            stroke={textColor}
            fontSize={12}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--cqf-surface)",
              borderColor: "var(--cqf-border)",
              color: "var(--cqf-text)",
              borderRadius: "var(--cqf-radius-sm)",
            }}
            labelFormatter={(label) => format(parseISO(label), "MMM d, yyyy")}
          />
          <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "10px" }} />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="Total"
            stroke="var(--cqf-info)"
            strokeWidth={3}
            dot={{ r: 4 }}
            activeDot={{ r: 6 }}
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="Approved"
            stroke="var(--cqf-success)"
            strokeWidth={2}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="Denied"
            stroke="var(--cqf-danger)"
            strokeWidth={2}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="Pending"
            stroke="var(--cqf-warning)"
            strokeWidth={2}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const LOC_COLORS: Record<NormalizedLoc, string> = {
  DTX: "var(--cqf-chart-dtx)",
  RTC: "var(--cqf-chart-rtc)",
  PHP: "var(--cqf-chart-php)",
  IOP: "var(--cqf-chart-iop)",
  OP: "var(--cqf-chart-op)",
  UNKNOWN: "var(--cqf-chart-unknown)",
};

export function LOCChart({ data, onLocDoubleClick }: LOCChartProps) {
  const chartData = useMemo(() => {
    const counts = new Map<NormalizedLoc, number>();

    for (const record of data) {
      const loc = normalizeLoc(record.loc);
      counts.set(loc, (counts.get(loc) ?? 0) + 1);
    }

    return Array.from(counts, ([name, value]) => ({
      name,
      value,
      fill: LOC_COLORS[name],
    })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  }, [data]);

  const [hovered, setHovered] = useState<{
    name: NormalizedLoc;
    dataset: typeof chartData;
  } | null>(null);
  const activeEntry =
    hovered?.dataset === chartData
      ? chartData.find((entry) => entry.name === hovered.name)
      : undefined;

  function handleSliceEnter(_entry: unknown, index: number) {
    const category = chartData[index];
    setHovered(category ? { name: category.name, dataset: chartData } : null);
  }

  const total = data.length;

  if (total === 0) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-sm text-[color:var(--cqf-text-secondary)]">
          No level of care data available for the selected filters.
        </p>
      </div>
    );
  }

  const handleLocDoubleClick = (entry: unknown) => {
    if (
      typeof entry === "object" &&
      entry !== null &&
      "name" in entry &&
      typeof entry.name === "string"
    ) {
      onLocDoubleClick?.(entry.name);
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-2">
      <div
        className="relative h-56 w-full"
        data-testid="loc-chart-plot"
        onMouseLeave={() => setHovered(null)}
      >
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              cx="50%"
              cy="50%"
              innerRadius="58%"
              outerRadius="92%"
              paddingAngle={2}
              dataKey="value"
              nameKey="name"
              stroke="var(--cqf-surface)"
              strokeWidth={2}
              isAnimationActive={false}
              onDoubleClick={handleLocDoubleClick}
              onMouseEnter={handleSliceEnter}
              onMouseLeave={() => setHovered(null)}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums">{total}</span>
          <span className="text-xs text-[color:var(--cqf-text-secondary)]">
            Authorizations
          </span>
        </div>
      </div>

      <div className="flex min-h-6 items-center justify-center text-xs">
        {activeEntry && (
          <span
            role="tooltip"
            className="text-[color:var(--cqf-text-secondary)] tabular-nums"
          >
            <span className="font-medium">{activeEntry.name}</span>
            {": "}
            {activeEntry.value}
          </span>
        )}
      </div>

      <table
        className="w-full text-left text-xs"
        aria-label="Level of care distribution"
      >
        <thead className="text-[color:var(--cqf-text-secondary)]">
          <tr className="border-b border-[var(--cqf-border)]">
            <th scope="col" className="px-2 py-1 font-medium">
              Level of care
            </th>
            <th scope="col" className="px-2 py-1 text-right font-medium">
              Count
            </th>
            <th scope="col" className="px-2 py-1 text-right font-medium">
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {chartData.map(({ name, value, fill }) => (
            <tr
              key={name}
              className="border-b border-[var(--cqf-border)] last:border-b-0"
            >
              <th scope="row" className="px-2 py-1 font-medium">
                {onLocDoubleClick ? (
                  <button
                    type="button"
                    aria-label={`Toggle ${name} level of care filter`}
                    className="cqf-action cqf-tone-accent inline-flex min-h-7 items-center gap-2"
                    onClick={() => onLocDoubleClick(name)}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 rounded-[2px]"
                      style={{ backgroundColor: fill }}
                    />
                    {name}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 rounded-[2px]"
                      style={{ backgroundColor: fill }}
                    />
                    {name}
                  </span>
                )}
              </th>
              <td className="px-2 py-1 text-right tabular-nums">{value}</td>
              <td className="px-2 py-1 text-right tabular-nums">
                {((value / total) * 100).toFixed(1)}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {onLocDoubleClick && (
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">
          Select a level of care in the legend to toggle its filter.
        </p>
      )}
    </div>
  );
}

export function DenialChart({ data, darkMode }: ChartProps) {
  const chartData = useMemo(() => {
    const denialCounts = data.reduce((acc, curr) => {
      const denialReason = String(curr.denialReason || "").trim();

      if (!denialReason || denialReason === "N/A") {
        return acc;
      }

      acc[denialReason] = (acc[denialReason] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    return Object.entries(denialCounts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [data]);

  const textColor = darkMode ? "#9CA3AF" : "#4B5563";
  const gridColor = darkMode ? "#374151" : "#E5E7EB";

  if (chartData.length === 0) {
    return (
      <div className="h-80 w-full flex items-center justify-center">
        <p
          className={
            darkMode ? "text-sm text-gray-400" : "text-sm text-gray-500"
          }
        >
          No denial reasons found for the selected filters.
        </p>
      </div>
    );
  }

  return (
    <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          layout="vertical"
          margin={{ top: 5, right: 30, left: 40, bottom: 5 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke={gridColor}
            horizontal={false}
          />
          <XAxis
            type="number"
            stroke={textColor}
            fontSize={12}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            dataKey="name"
            type="category"
            stroke={textColor}
            fontSize={12}
            tickLine={false}
            axisLine={false}
            width={100}
          />
          <Tooltip
            cursor={{ fill: darkMode ? "#374151" : "#F3F4F6" }}
            contentStyle={{
              backgroundColor: darkMode ? "#1F2937" : "#FFFFFF",
              borderColor: darkMode ? "#374151" : "#E5E7EB",
              color: darkMode ? "#F3F4F6" : "#111827",
              borderRadius: "8px",
            }}
          />
          <Bar
            dataKey="value"
            fill="#F43F5E"
            radius={[0, 4, 4, 0]}
            barSize={24}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
