'use client';

import { useEffect, useRef } from 'react';

const TILE = 96;
const ROWS = Array.from({ length: 12 }, (_, row) => row);
/** Fine threads that meet the next tile without a seam. */
const THREADS = ROWS.map((row) => {
  const y = 4 + row * 8;
  const points = Array.from({ length: 49 }, (_, index) => {
    const x = index * 2;
    const wave = 5 * Math.sin((x / TILE) * 4 * Math.PI + (row * Math.PI) / 6);
    return `${x} ${(y + wave).toFixed(1)}`;
  });
  return `M${points.join('L')}`;
});

/** A pattern printed on the whole page that shows only under the pointer. */
export function Lamp() {
  const ref = useRef(null);
  useEffect(() => {
    const move = ({ clientX, clientY, pointerType }) => {
      const { style } = ref.current;
      style.setProperty('--x', `${clientX}px`);
      style.setProperty('--y', `${clientY}px`);
      // A finger is no lamp: it would stay on after the touch.
      style.opacity = pointerType === 'mouse' ? '1' : '0';
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      className="text-lamp pointer-events-none fixed inset-0 size-full opacity-0 transition-opacity duration-700 [mask-image:radial-gradient(15rem_circle_at_var(--x)_var(--y),black,transparent)]"
    >
      <defs>
        <pattern id="lamp-print" width={TILE} height={TILE} patternUnits="userSpaceOnUse">
          <g fill="none" stroke="currentColor" strokeWidth="0.5" opacity="0.55">
            {THREADS.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#lamp-print)" />
    </svg>
  );
}
