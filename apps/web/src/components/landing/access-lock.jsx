'use client';

import { useState } from 'react';
import { braid } from './geometry';

/** The order in which the API asks. The first refusal is final. */
const PINS = [
  { name: 'Signed in', refusal: 'Nobody is signed in.', drop: 34 },
  { name: 'Role allows it', refusal: 'None of their roles includes the permission.', drop: 52 },
  { name: 'Same organization', refusal: 'For them, this application does not exist.', drop: 26 },
  { name: 'Still in use', refusal: 'The application is deactivated.', drop: 44 },
  { name: 'A policy allows it', refusal: 'No policy allows it, and no answer means no.', drop: 30 },
  {
    name: 'No policy forbids it',
    refusal: 'One policy forbids it. That outweighs any that allow.',
    drop: 48,
  },
];
const SHEAR = 128;
const hatch = (x, top, height) =>
  Array.from({ length: Math.floor(height / 5) }, (_, i) => `M${x - 22} ${top + 4 + i * 5}h44`).join(
    '',
  );
const spring = (x, bottom) =>
  `M${x} 8${Array.from({ length: 11 }, (_, i) => `L${x + (i % 2 ? 13 : -13)} ${(8 + ((bottom - 8) * (i + 0.5)) / 11).toFixed(1)}`).join('')}L${x} ${bottom}`;
const EASE = 'transition-transform duration-500 ease-out motion-reduce:transition-none';

/** A pin tumbler lock. It opens when every pin is at the line, and only then. */
export function AccessLock() {
  const [set, setSet] = useState([true, true, true, true, false, true]);
  const refused = set.indexOf(false);
  const isOpen = refused === -1;
  return (
    <div>
      <p
        role="status"
        className="mb-10 min-h-20 max-w-3xl text-2xl text-balance leading-snug font-semibold [font-stretch:112%] sm:text-3xl"
      >
        <span className={isOpen ? 'text-engrave-teal' : 'text-engrave-rose'}>
          {isOpen ? 'Allowed. ' : 'Denied. '}
        </span>
        <span>
          {isOpen
            ? 'Ada can rename the application, and the audit log says so.'
            : PINS[refused].refusal}
        </span>
      </p>
      <Pins set={set} gap={96} className="sm:hidden" />
      <Pins set={set} gap={192} className="max-sm:hidden" />
      <div
        role="group"
        aria-label="What is true about the request"
        className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:mx-[0.65%] lg:grid-cols-6 lg:gap-4"
      >
        {PINS.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            role="switch"
            aria-checked={set[index]}
            onClick={() => setSet(set.map((value, at) => (at === index ? !value : value)))}
            className="border-line bg-surface hover:border-line-strong flex min-h-20 flex-col justify-between rounded-sm border p-3 text-left text-sm"
          >
            <span className="leading-snug font-semibold">{name}</span>
            <span className={set[index] ? 'text-engrave-teal' : 'text-engrave-rose'}>
              {set[index] ? 'Yes' : 'No'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** @param gap Between the pins. Closer together, they are larger on narrow screens. */
function Pins({ set, gap, className }) {
  const isOpen = !set.includes(false);
  const width = gap * set.length + 16;
  const line = braid(4, {
    a: [0, SHEAR + 0.5],
    b: [width, SHEAR + 0.5],
    amplitude: 7,
    waves: Math.round(width / 85),
    points: 320,
  });
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} 236`}
      className={`w-full overflow-visible ${className}`}
    >
      {PINS.map(({ name, drop }, index) => {
        const x = gap * (index + 0.5) + 8;
        const isSet = set[index];
        const offset = isSet ? 0 : drop;
        return (
          <g key={name} fill="none" strokeWidth="1.4">
            <path d={`M${x - 26} 0V${SHEAR}M${x + 26} 0V${SHEAR}`} className="stroke-line" />
            <path
              d={spring(x, SHEAR - 52)}
              vectorEffect="non-scaling-stroke"
              style={{ transform: `scaleY(${1 + offset / 68})`, transformOrigin: `${x}px 8px` }}
              className={`stroke-line-strong ${EASE}`}
            />
            <g
              style={{ transform: `translateY(${offset}px)` }}
              className={`stroke-line-strong ${EASE}`}
            >
              <rect
                x={x - 22}
                y={SHEAR - 52}
                width="44"
                height="50"
                rx="2"
                className="fill-paper"
              />
              <path d={hatch(x, SHEAR - 52, 48)} strokeWidth="0.8" />
            </g>
            <g
              style={{ transform: `translate(${isOpen ? 44 : 0}px, ${offset}px)` }}
              className={`${EASE} ${isSet ? 'stroke-engrave-teal' : 'stroke-engrave-rose'} ${isOpen ? 'delay-200' : ''}`}
            >
              <path
                d={`M${x - 22} ${SHEAR + 3}h44v38l-16 16h-12l-16 -16z`}
                className="fill-paper"
                strokeWidth="1.8"
              />
              <path d={hatch(x, SHEAR + 3, 38)} strokeWidth="0.9" />
            </g>
          </g>
        );
      })}
      {/* The line itself: a braid that pulls straight when the lock opens. */}
      <g
        fill="none"
        strokeWidth="1.2"
        style={{
          transform: `scaleY(${isOpen ? 0.06 : 1})`,
          transformOrigin: `0 ${SHEAR + 0.5}px`,
        }}
        className={`transition-[transform,stroke] duration-700 motion-reduce:transition-none ${isOpen ? 'stroke-engrave-teal' : 'stroke-line-strong'}`}
      >
        {line.map((d) => (
          <path key={d} d={d} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  );
}
