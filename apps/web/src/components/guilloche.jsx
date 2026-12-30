// A guilloché rosette: the interlaced engraving used on passports and
// certificates because it is hard to copy. Each band is one closed wave,
// repeated at small rotations until the lines weave together.
const SIZE = 800;
const CENTER = SIZE / 2;
const POINTS = 540;

const BANDS = [
  { id: 'outer', radius: 318, amplitude: 66, lobes: 12, copies: 14 },
  { id: 'middle', radius: 208, amplitude: 58, lobes: 9, copies: 12 },
  { id: 'inner', radius: 104, amplitude: 48, lobes: 6, copies: 10 },
];

function wavePath({ radius, amplitude, lobes }) {
  const points = Array.from({ length: POINTS }, (_, index) => {
    const angle = (index / POINTS) * 2 * Math.PI;
    const distance = radius + amplitude * Math.sin(lobes * angle);
    const x = CENTER + distance * Math.cos(angle);
    const y = CENTER + distance * Math.sin(angle);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join('L')}Z`;
}

export function Guilloche({ className }) {
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={`pointer-events-none ${className ?? ''}`}
    >
      <defs>
        <linearGradient id="guilloche-ink" gradientUnits="userSpaceOnUse" x2={SIZE} y2={SIZE}>
          <stop offset="0.15" stopColor="var(--color-engrave-teal)" />
          <stop offset="0.85" stopColor="var(--color-engrave-rose)" />
        </linearGradient>
        {BANDS.map((band) => (
          <path key={band.id} id={`guilloche-${band.id}`} d={wavePath(band)} />
        ))}
      </defs>
      <g fill="none" stroke="url(#guilloche-ink)" strokeWidth="0.9">
        {BANDS.flatMap(({ id, lobes, copies }) =>
          Array.from({ length: copies }, (_, index) => (
            <use
              key={`${id}-${index}`}
              href={`#guilloche-${id}`}
              transform={`rotate(${((index * 360) / (lobes * copies)).toFixed(3)} ${CENTER} ${CENTER})`}
            />
          )),
        )}
      </g>
    </svg>
  );
}
