'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDay, formatNumber } from '@/lib/format';

const HEIGHT = 220;
const MARGIN = { top: 12, right: 12, bottom: 26, left: 40 };
const SERIES = [
  {
    key: 'succeeded',
    label: 'Succeeded',
    stroke: 'stroke-chart-1',
    fill: 'fill-chart-1',
    background: 'bg-chart-1',
  },
  {
    key: 'failed',
    label: 'Failed',
    stroke: 'stroke-chart-2',
    fill: 'fill-chart-2',
    background: 'bg-chart-2',
  },
];

/** Round steps, so that the axis has whole and easy numbers. */
function toTicks(max) {
  const rough = Math.max(max, 4) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].find((factor) => factor * power >= rough) * power);
  return Array.from({ length: Math.ceil(Math.max(max, 4) / step) + 1 }, (_, index) => index * step);
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Sign-ins of end users for each day. */
export function SignInChart({ days }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState(null);
  const [isTable, setIsTable] = useState(false);

  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const ticks = toTicks(Math.max(...days.flatMap(({ succeeded, failed }) => [succeeded, failed])));
  const step = days.length > 1 ? plotWidth / (days.length - 1) : 0;
  const x = (index) => MARGIN.left + (days.length > 1 ? index * step : plotWidth / 2);
  const y = (value) => MARGIN.top + plotHeight * (1 - value / ticks.at(-1));
  const labelEvery = Math.max(1, Math.ceil((days.length * 58) / Math.max(plotWidth, 1)));
  const day = active === null ? null : days[active];

  function onPointerMove(event) {
    const left = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const index = step ? Math.round((left - MARGIN.left) / step) : 0;
    setActive(Math.min(days.length - 1, Math.max(0, index)));
  }
  function onKeyDown(event) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    setActive(Math.min(days.length - 1, Math.max(0, (active ?? days.length - 1) + move)));
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
        <ul className="flex gap-5">
          {SERIES.map(({ key, label, background }) => (
            <li key={key} className="flex items-center gap-2">
              <span aria-hidden="true" className={`h-0.5 w-4 rounded-full ${background}`} />
              {label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setIsTable(!isTable)}
          className="text-ink-soft hover:text-ink underline underline-offset-4"
        >
          {isTable ? 'Show the chart' : 'Show as a table'}
        </button>
      </div>
      {isTable && (
        <div
          className="max-h-64 overflow-y-auto"
          tabIndex={0}
          role="region"
          aria-label="Sign-ins by day"
        >
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="sr-only">Sign-ins of end users by day, in UTC</caption>
            <thead className="text-ink-soft">
              <tr>
                <th scope="col" className="py-1.5 font-medium">
                  Day
                </th>
                <th scope="col" className="py-1.5 font-medium">
                  Succeeded
                </th>
                <th scope="col" className="py-1.5 font-medium">
                  Failed
                </th>
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {days.toReversed().map(({ date, succeeded, failed }) => (
                <tr key={date}>
                  <td className="py-1.5">{formatDay(date)}</td>
                  <td>{formatNumber(succeeded)}</td>
                  <td>{formatNumber(failed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div ref={ref} className={`relative ${isTable ? 'hidden' : ''}`}>
        <svg
          role="img"
          aria-label="Sign-ins of end users by day. Use the arrow keys to read single days."
          tabIndex={0}
          width={width}
          height={HEIGHT}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setActive(null)}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
          className="block touch-pan-y"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-line"
              />
              <text
                x={MARGIN.left - 8}
                y={y(tick) + 4}
                textAnchor="end"
                className="fill-ink-soft text-[0.75rem] tabular-nums"
              >
                {formatNumber(tick)}
              </text>
            </g>
          ))}
          {days.map(({ date }, index) =>
            // Counted from today, so that today always has its label.
            (days.length - 1 - index) % labelEvery === 0 ? (
              <text
                key={date}
                x={x(index)}
                y={HEIGHT - 6}
                textAnchor={index === days.length - 1 ? 'end' : 'middle'}
                className="fill-ink-soft text-[0.75rem]"
              >
                {formatDay(date)}
              </text>
            ) : null,
          )}
          {active !== null && (
            <line
              x1={x(active)}
              x2={x(active)}
              y1={MARGIN.top}
              y2={MARGIN.top + plotHeight}
              className="stroke-line-strong"
            />
          )}
          {SERIES.map(({ key, stroke, fill }) => (
            <g key={key}>
              <polyline
                points={days.map((one, index) => `${x(index)},${y(one[key])}`).join(' ')}
                className={`fill-none ${stroke}`}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {(day || days.length === 1) && (
                <circle
                  cx={x(active ?? 0)}
                  cy={y((day ?? days[0])[key])}
                  r={4.5}
                  strokeWidth={2}
                  className={`stroke-surface ${fill}`}
                />
              )}
            </g>
          ))}
        </svg>
        {day && (
          <div
            role="status"
            className="border-line bg-surface shadow-raised pointer-events-none absolute top-2 rounded-md border px-3 py-2 text-sm"
            style={
              x(active) > width / 2 ? { right: width - x(active) + 10 } : { left: x(active) + 10 }
            }
          >
            <p className="text-ink-soft">{formatDay(day.date)}</p>
            {SERIES.map(({ key, label, background }) => (
              <p key={key} className="flex items-center gap-2 whitespace-nowrap">
                <span aria-hidden="true" className={`h-0.5 w-3 rounded-full ${background}`} />
                <span className="font-semibold tabular-nums">{formatNumber(day[key])}</span>
                <span className="text-ink-soft">{label.toLowerCase()}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
