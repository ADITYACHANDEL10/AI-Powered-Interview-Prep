import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { AXIS_KEYS, AXIS_LABELS } from '@shared/deliveryScoring.js';
import { Eyebrow } from '../ui/Panel.jsx';

/**
 * MetricsRadarChart — the five-axis performance shape.
 *
 * Axis order and labels come from shared/deliveryScoring.js so the chart can
 * never drift out of step with the scoring engine that produced the numbers.
 *
 * Unmeasured axes are rendered at 0 but explicitly listed as "not measured"
 * below the chart. That distinction is important and easy to get wrong: a
 * candidate who never opened the canvas has NO architecture score, which is not
 * the same as scoring zero on architecture, and the summary must not average
 * them as if it were.
 */
export function MetricsRadarChart({ axes, benchmarks, height = 300 }) {
  if (!axes) return null;

  const data = AXIS_KEYS.map((key) => ({
    axis: AXIS_LABELS[key],
    key,
    score: axes[key] == null ? 0 : Math.round(axes[key]),
    measured: axes[key] != null,
    benchmark: benchmarks?.[key] == null ? null : Math.round(benchmarks[key]),
  }));

  const unmeasured = data.filter((d) => !d.measured);
  const hasBenchmark = data.some((d) => d.benchmark != null);

  return (
    <div className="space-y-3">
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={data} outerRadius="72%">
            <PolarGrid stroke="#222D35" />
            <PolarAngleAxis
              dataKey="axis"
              tick={{ fill: '#93A3AE', fontSize: 11, fontFamily: 'Inter, system-ui' }}
            />
            <PolarRadiusAxis
              domain={[0, 100]}
              tickCount={5}
              tick={{ fill: '#5C6D79', fontSize: 9 }}
              axisLine={false}
            />

            {hasBenchmark && (
              <Radar
                name="Role benchmark"
                dataKey="benchmark"
                stroke="#5C6D79"
                strokeDasharray="4 3"
                fill="none"
                isAnimationActive={false}
              />
            )}

            <Radar
              name="Your session"
              dataKey="score"
              stroke="#35E0C4"
              strokeWidth={2}
              fill="#35E0C4"
              fillOpacity={0.18}
              isAnimationActive={false}
            />

            <Tooltip
              contentStyle={{
                background: '#11171B',
                border: '1px solid #222D35',
                borderRadius: 4,
                fontFamily: 'Inter, system-ui',
                fontSize: 12,
              }}
              labelStyle={{ color: '#E8EDF0' }}
              formatter={(value, name, entry) => {
                if (name === 'Your session' && !entry?.payload?.measured) {
                  return ['not measured', name];
                }
                return [value, name];
              }}
            />
          </RadarChart>
        </ResponsiveContainer>
      </div>

      {hasBenchmark && (
        <div className="flex items-center gap-4 px-1">
          <span className="flex items-center gap-1.5 font-mono text-[0.6875rem] text-chalk-faint">
            <span className="h-0.5 w-4 bg-signal" aria-hidden="true" /> your session
          </span>
          <span className="flex items-center gap-1.5 font-mono text-[0.6875rem] text-chalk-faint">
            <span
              className="h-0 w-4 border-t border-dashed border-chalk-faint"
              aria-hidden="true"
            />{' '}
            role benchmark
          </span>
        </div>
      )}

      {unmeasured.length > 0 && (
        <div className="space-y-1 border-t border-console-600 pt-3">
          <Eyebrow>Not measured</Eyebrow>
          <p className="text-sm leading-relaxed text-chalk-faint">
            {unmeasured.map((d) => d.axis).join(', ')} — excluded from the overall score
            rather than counted as zero.
          </p>
        </div>
      )}
    </div>
  );
}

export default MetricsRadarChart;
