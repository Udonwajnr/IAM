/**
 * The curves of the landing page. Rounded, so that the server and the browser
 * write the same text.
 */
const TURN = 2 * Math.PI;
const toPath = (points, end = '') =>
  `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}${end}`;
const range = (count) => Array.from({ length: count }, (_, index) => index);

/** A closed wave around a center: one thread of a guilloché. */
export function ringPath({ x, y, radius, amplitude, lobes, phase = 0, points = 240 }) {
  return toPath(
    range(points).map((index) => {
      const angle = (index / points) * TURN;
      const distance = radius + amplitude * Math.sin(lobes * angle + phase);
      return [x + distance * Math.cos(angle), y + distance * Math.sin(angle)];
    }),
    'Z',
  );
}

/** Threads that together make a woven ring. */
export const weaveRing = (count, ring) =>
  range(count).map((index) => ringPath({ ...ring, phase: (index / count) * TURN }));

/** One thread along a bowed line from `a` to `b`. It is thin at both ends. */
export function threadPath({ a, b, bow = 0, amplitude = 0, waves = 4, phase = 0, points = 90 }) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  const normal = [-dy / length, dx / length];
  return toPath(
    range(points + 1).map((index) => {
      const t = index / points;
      const swell = Math.sin(Math.PI * t);
      const offset = bow * swell + amplitude * swell * Math.sin(waves * TURN * t + phase);
      return [a[0] + dx * t + normal[0] * offset, a[1] + dy * t + normal[1] * offset];
    }),
  );
}

/** Threads that together make a braid. */
export const braid = (count, thread) =>
  range(count).map((index) => threadPath({ ...thread, phase: (index / count) * TURN }));
