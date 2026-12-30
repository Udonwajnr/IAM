import { threadPath, weaveRing } from './geometry';

const WORLDS = [
  { name: 'Acme', x: 170, y: 250, radius: 128, people: 9, seconds: 70 },
  { name: 'Birch', x: 600, y: 160, radius: 112, people: 7, seconds: 54 },
  { name: 'Cobalt', x: 500, y: 440, radius: 86, people: 5, seconds: 44 },
];
/** From inside Acme up to the wall of Birch. */
const WALL = [494, 187];
const ATTEMPT = threadPath({ a: [200, 240], b: WALL, bow: -38 });

/** Organizations as closed worlds, and a request that does not get into another one. */
export function TenantWorlds() {
  return (
    <div className="relative">
      <svg aria-hidden="true" viewBox="0 0 740 580" className="block w-full overflow-visible">
        {WORLDS.map(({ name, x, y, radius, people, seconds }) => (
          <g key={name}>
            <g fill="none" strokeWidth="0.9" className="stroke-line-strong">
              {weaveRing(8, { x, y, radius, amplitude: 9, lobes: 24 }).map((d) => (
                <path key={d} d={d} />
              ))}
            </g>
            {[0.42, 0.7].map((share, ring) => (
              <g
                key={share}
                style={{
                  transformOrigin: `${x}px ${y}px`,
                  animationDuration: `${seconds * (ring + 1)}s`,
                  animationDirection: ring ? 'reverse' : 'normal',
                }}
                className="orbit fill-engrave-teal"
              >
                {Array.from({ length: people - ring * 2 }, (_, index) => {
                  const angle = (index / (people - ring * 2)) * 2 * Math.PI;
                  const distance = radius * share;
                  return (
                    <circle
                      key={index}
                      cx={(x + distance * Math.cos(angle)).toFixed(1)}
                      cy={(y + distance * Math.sin(angle)).toFixed(1)}
                      r={index % 3 ? 3.5 : 5}
                    />
                  );
                })}
              </g>
            ))}
          </g>
        ))}
        <g fill="none" strokeLinecap="round" className="stroke-engrave-rose">
          <path d={ATTEMPT} strokeWidth="1" strokeDasharray="2 8" opacity="0.6" />
          <path
            d={ATTEMPT}
            pathLength="1"
            strokeWidth="9"
            opacity="0.25"
            className="comet-refused"
          />
          <path d={ATTEMPT} pathLength="1" strokeWidth="3" className="comet-refused" />
          <circle cx={WALL[0]} cy={WALL[1]} r="20" strokeWidth="2.5" className="strike" />
        </g>
      </svg>
      {WORLDS.map(({ name, x, y, radius }) => (
        <p
          key={name}
          style={{ left: `${(x / 740) * 100}%`, top: `${((y + radius + 14) / 580) * 100}%` }}
          className="absolute -translate-x-1/2 text-sm font-semibold"
        >
          {name}
        </p>
      ))}
    </div>
  );
}
