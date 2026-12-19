"use client";
import { TrendingUp, TrendingDown, Sparkles } from "lucide-react";
import { useAsync } from "@/components/feature";
import { Section, Loading, Empty, Stat } from "@/components/ui";
import { get, ksh } from "@/lib/api";

/**
 * Shared contribution-forecast view. Fetches history + AI forecast for a group
 * (and optionally a single member) and renders one combined chart.
 */
export default function PredictionView({ groupId, memberScope = false }) {
  const q = groupId ? `/predictions/contribution?groupId=${groupId}${memberScope ? "&scope=me" : ""}` : null;
  const { data, loading, error } = useAsync(
    () => (q ? get(q) : Promise.resolve(null)), [q]
  );

  if (!groupId) return <Empty icon={<Sparkles size={40} />}>Join or select a group to see its forecast.</Empty>;
  if (loading) return <Loading label="Asking the AI model…" />;
  if (error || !data) return <Empty>Could not load a forecast yet. Add a few contributions first.</Empty>;

  const history = Array.isArray(data.history) ? data.history : [];
  const forecast = Array.isArray(data.forecast) ? data.forecast : [];
  const lastHistory = history.at(-1);
  const labels = [...history.map((point) => point.label), ...forecast.map((point) => point.label)];
  const actualValues = history.map((point) => finiteAmount(point.amount));
  const forecastValues = [
    ...(lastHistory ? [finiteAmount(lastHistory.amount)] : []),
    ...forecast.map((point) => finiteAmount(point.amount)),
  ];
  const chartMax = Math.max(100, ...actualValues, ...forecastValues, 0) * 1.15;
  const chartWidth = 900;
  const chartHeight = 360;
  const chartMargin = { top: 48, right: 24, bottom: 52, left: 76 };
  const plotWidth = chartWidth - chartMargin.left - chartMargin.right;
  const plotHeight = chartHeight - chartMargin.top - chartMargin.bottom;
  const x = (index) => chartMargin.left + (labels.length <= 1 ? plotWidth / 2 : (index / (labels.length - 1)) * plotWidth);
  const y = (value) => chartMargin.top + plotHeight - (value / chartMax) * plotHeight;
  const actualPoints = actualValues.map((value, index) => ({ x: x(index), y: y(value), value, label: labels[index] }));
  const forecastPoints = forecastValues.map((value, index) => {
    const pointIndex = Math.max(0, history.length - 1) + index;
    return { x: x(pointIndex), y: y(value), value, label: labels[pointIndex] };
  });
  const actualPath = svgLinePath(actualPoints);
  const forecastPath = svgLinePath(forecastPoints);
  const actualAreaPath = actualPoints.length
    ? `${actualPath} L ${actualPoints.at(-1).x} ${chartMargin.top + plotHeight} L ${actualPoints[0].x} ${chartMargin.top + plotHeight} Z`
    : "";
  const gradientId = `prediction-area-${groupId}-${memberScope ? "member" : "group"}`;
  const s = data.summary || {};
  const up = (s.trend ?? 0) >= 0;
  const hasContributionHistory = history.some((point) => Number(point.amount) > 0);
  const formatAxisValue = (value) => (
    Math.abs(value) >= 1000
      ? `${Number((value / 1000).toFixed(1))}k`
      : Number(value).toLocaleString("en-KE")
  );

  return (
    <div className="stack" style={{ "--s": "20px" }}>
      <div className="stat-row">
        <Stat label="Next period (forecast)" value={ksh(s.nextPeriod)} foot={`${memberScope ? "your" : "group"} expected contribution`} />
        <Stat label="Trend" value={<span style={{ color: up ? "var(--green)" : "var(--spark-700)" }}>{up ? "▲" : "▼"} {Math.abs(Math.round((s.trend || 0) * 100))}%</span>} foot="vs. recent average" />
        <Stat label="Model confidence" value={`${Math.round((s.confidence ?? 0) * 100)}%`} foot={s.model || "gradient boosting"} />
      </div>

      <Section title="Contribution forecast" icon={up ? <TrendingUp size={18} className="muted" /> : <TrendingDown size={18} className="muted" />}>
        <div className="chart-wrap" style={{ width: "100%", minWidth: 0, padding: 8, border: "1px solid #d7e5f2", borderRadius: 14, background: "linear-gradient(180deg, #f8fbff 0%, #fff 100%)" }}>
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            role="img"
            aria-label={`Contribution forecast chart showing ${actualPoints.length} months of actual contributions and ${forecast.length} forecast periods`}
            style={{ display: "block", width: "100%", height: "auto", minHeight: 280, overflow: "visible" }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0284c7" stopOpacity=".30" />
                <stop offset="100%" stopColor="#0284c7" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
              const value = chartMax * fraction;
              const lineY = y(value);
              return (
                <g key={fraction}>
                  <line x1={chartMargin.left} x2={chartWidth - chartMargin.right} y1={lineY} y2={lineY} stroke="#d7e4f0" strokeDasharray={fraction === 0 ? undefined : "4 5"} />
                  <text x={chartMargin.left - 10} y={lineY + 4} textAnchor="end" fill="#334e68" fontSize="12" fontWeight="600">{formatAxisValue(value)}</text>
                </g>
              );
            })}
            {lastHistory && (
              <g>
                <line x1={x(history.length - 1)} x2={x(history.length - 1)} y1={chartMargin.top} y2={chartMargin.top + plotHeight} stroke="#64748b" strokeDasharray="5 5" />
                <text x={Math.min(x(history.length - 1) + 8, chartWidth - 140)} y={chartMargin.top + 14} fill="#334e68" fontSize="11" fontWeight="700">Forecast starts</text>
              </g>
            )}
            {actualAreaPath && <path d={actualAreaPath} fill={`url(#${gradientId})`} />}
            {actualPath && <path d={actualPath} fill="none" stroke="#0369a1" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
            {forecastPath && <path d={forecastPath} fill="none" stroke="#c2410c" strokeWidth="4" strokeDasharray="9 6" strokeLinecap="round" strokeLinejoin="round" />}
            {actualPoints.map((point, index) => (
              <g key={`actual-${index}`}>
                <circle cx={point.x} cy={point.y} r="5" fill="#0369a1" stroke="#fff" strokeWidth="2" />
                <title>{`${point.label}: Actual ${ksh(point.value)}`}</title>
              </g>
            ))}
            {forecastPoints.slice(lastHistory ? 1 : 0).map((point, index) => (
              <g key={`forecast-${index}`}>
                <circle cx={point.x} cy={point.y} r="5.5" fill="#c2410c" stroke="#fff" strokeWidth="2" />
                <title>{`${point.label}: Forecast ${ksh(point.value)}`}</title>
              </g>
            ))}
            {labels.map((label, index) => (
              <text key={`${label}-${index}`} x={x(index)} y={chartHeight - 18} textAnchor="middle" fill="#334e68" fontSize="12" fontWeight="600">{label}</text>
            ))}
            <g transform={`translate(${chartMargin.left + 12}, 20)`}>
              <line x1="0" x2="24" y1="0" y2="0" stroke="#0369a1" strokeWidth="4" strokeLinecap="round" />
              <circle cx="12" cy="0" r="4" fill="#0369a1" stroke="#fff" strokeWidth="1.5" />
              <text x="32" y="4" fill="#243b53" fontSize="12" fontWeight="700">Actual contributions</text>
              <line x1="200" x2="224" y1="0" y2="0" stroke="#c2410c" strokeWidth="4" strokeDasharray="7 4" strokeLinecap="round" />
              <circle cx="212" cy="0" r="4" fill="#c2410c" stroke="#fff" strokeWidth="1.5" />
              <text x="232" y="4" fill="#243b53" fontSize="12" fontWeight="700">AI forecast</text>
            </g>
          </svg>
        </div>
        {!hasContributionHistory && (
          <p className="tiny" style={{ marginTop: 10 }}>
            No contributions were recorded in the last six months. The forecast will become more useful as contribution history builds.
          </p>
        )}
        <p className="tiny" style={{ marginTop: 10 }}>
          The solid blue line shows actual contributions; the dashed burnt-orange line shows the AI model&rsquo;s
          forecast for the coming periods, starting from the latest actual month, so you can plan ahead.
        </p>
      </Section>
    </div>
  );
}

function finiteAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

function svgLinePath(points) {
  return points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
}
