'use client';

import { useEffect, useRef, useState } from 'react';
import { braid, ringPath, threadPath, weaveRing } from './geometry';
import { useIsVisible, useMotion } from './motion';

const SECONDS = 4.5;
const BROWSER = [110, 330];
const HUB = [360, 100];
const APP = [610, 330];

const LINES = {
  ask: { a: BROWSER, b: HUB, bow: -34 },
  back: { a: HUB, b: BROWSER, bow: -34 },
  hand: { a: BROWSER, b: APP, bow: 26 },
  trade: { a: APP, b: HUB, bow: 34 },
  tokens: { a: HUB, b: APP, bow: 34 },
};
const around = ([x, y], radius) => ringPath({ x, y, radius, amplitude: 0, lobes: 1 });
const along = (line) => threadPath({ ...LINES[line], amplitude: 0 });

/** Each with the ways that light takes, one after the other. */
const STEPS = [
  {
    title: 'The browser asks',
    text: 'Your application sends the browser with a challenge that only it can answer later.',
    at: 'hub',
    ways: [along('ask')],
    code: `GET /oauth/authorize
  response_type=code
  client_id=0f6c…
  scope=openid profile
  code_challenge_method=S256
  code_challenge=E9Melhoa…`,
  },
  {
    title: 'The person proves who they are',
    text: 'A password and a code from their phone, or the identity provider of their company.',
    at: 'hub',
    ways: [around(HUB, 78), around(HUB, 92)],
    code: `password        correct
6-digit code    correct
consent         given

amr  ["pwd", "otp", "mfa"]`,
  },
  {
    title: 'A code travels back',
    text: 'It works once, for a minute, and is useless to anyone who does not know the answer to the challenge.',
    at: 'browser',
    ways: [along('back'), along('hand')],
    code: `303 See Other
Location: https://shop.example/callback
  ?code=SplxlOBe…
  &state=af0ifjsl…
  &iss=https://id.example.com`,
  },
  {
    title: 'Your server trades it for tokens',
    text: 'Now it gives the answer. A second attempt with the same code ends the tokens of the first.',
    at: 'app',
    ways: [along('trade'), along('tokens')],
    code: `POST /oauth/token
  grant_type=authorization_code
  code=SplxlOBe…
  code_verifier=dBjftJeZ…

200 OK
  access_token, id_token, refresh_token`,
  },
  {
    title: 'Your API checks, by itself',
    text: 'With our public keys and a standard library. No request to us for each call.',
    at: 'app',
    ways: [around(APP, 66), around(APP, 80)],
    code: `await jwtVerify(token, keys, {
  issuer,
  audience,
  typ: 'at+jwt',
  algorithms: ['ES256'],
});`,
  },
];

const BRAIDS = [LINES.ask, LINES.hand, LINES.trade].flatMap((line) =>
  braid(5, { ...line, amplitude: 11, waves: 5 }),
);
const HUB_RINGS = weaveRing(9, { x: HUB[0], y: HUB[1], radius: 52, amplitude: 11, lobes: 9 });
const NODES = [
  { id: 'browser', name: 'Browser', at: BROWSER },
  { id: 'app', name: 'Your application', at: APP },
];

export function SignInJourney() {
  const ref = useRef(null);
  const [step, setStep] = useState(0);
  const [isLed, setIsLed] = useState(true);
  const { isMoving } = useMotion();
  const isVisible = useIsVisible(ref);
  const isRunning = isLed && isMoving && isVisible;

  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = setTimeout(() => setStep((step + 1) % STEPS.length), SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [isRunning, step]);

  const { ways, code, at } = STEPS[step];
  return (
    <div ref={ref} className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ol className="order-2 lg:order-1">
        {STEPS.map(({ title, text }, index) => {
          const isCurrent = index === step;
          return (
            <li key={title} className="border-line border-t last:border-b">
              <button
                type="button"
                aria-expanded={isCurrent}
                onClick={() => {
                  setStep(index);
                  setIsLed(false);
                }}
                className="flex w-full items-baseline gap-4 py-4 text-left"
              >
                <span
                  aria-hidden="true"
                  className={`w-4 tabular-nums ${isCurrent ? 'text-engrave-teal' : 'text-ink-soft'}`}
                >
                  {index + 1}
                </span>
                <span
                  className={`text-lg font-semibold transition-[font-stretch,color] duration-500 ${isCurrent ? '[font-stretch:114%]' : 'text-ink-soft hover:text-ink [font-stretch:100%]'}`}
                >
                  {title}
                </span>
              </button>
              <div
                className={`grid transition-[grid-template-rows] duration-500 motion-reduce:transition-none ${isCurrent ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
              >
                <p
                  inert={!isCurrent}
                  className="text-ink-soft overflow-hidden pl-8 leading-relaxed"
                >
                  <span className="block pb-5">{text}</span>
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="order-1 min-w-0 lg:order-2">
        <div className="relative">
          <svg aria-hidden="true" viewBox="0 0 720 430" className="block w-full overflow-visible">
            <g fill="none" className="stroke-line" strokeWidth="1.2">
              {BRAIDS.map((d) => (
                <path key={d} d={d} />
              ))}
            </g>
            <g
              fill="none"
              strokeWidth="1"
              className={`transition-colors duration-500 ${at === 'hub' ? 'stroke-engrave-teal' : 'stroke-line-strong'}`}
            >
              {HUB_RINGS.map((d) => (
                <path key={d} d={d} />
              ))}
            </g>
            {NODES.map(({ id, at: [x, y] }) => (
              <g
                key={id}
                fill="none"
                strokeWidth="1.6"
                className={`transition-colors duration-500 ${at === id ? 'stroke-engrave-teal' : 'stroke-line-strong'}`}
              >
                <circle cx={x} cy={y} r="46" className="fill-paper" />
                {id === 'browser' ? (
                  <path
                    d={`M${x - 22} ${y - 16}h44v32h-44zM${x - 22} ${y - 7}h44M${x - 17} ${y - 11.5}h5`}
                  />
                ) : (
                  <path d={`M${x - 8} ${y - 14}l-14 14l14 14M${x + 8} ${y - 14}l14 14l-14 14`} />
                )}
              </g>
            ))}
            {/* The key starts the light again at every step. */}
            <g key={step} fill="none" strokeLinecap="round" className="stroke-engrave-teal">
              {ways.map((d, index) => (
                <g key={d} style={{ '--delay': `${index * 1.1}s` }}>
                  <path
                    d={d}
                    pathLength="1"
                    strokeWidth="9"
                    opacity="0.25"
                    className="comet [animation-delay:var(--delay)]"
                  />
                  <path
                    d={d}
                    pathLength="1"
                    strokeWidth="3"
                    className="comet [animation-delay:var(--delay)]"
                  />
                </g>
              ))}
            </g>
          </svg>
          <Place at={HUB} below={86}>
            IdentityHub
          </Place>
          {NODES.map(({ id, name, at: place }) => (
            <Place key={id} at={place} below={58}>
              {name}
            </Place>
          ))}
        </div>
        <pre className="border-line bg-surface mt-4 min-h-52 overflow-x-auto border-l-2 border-l-engrave-teal px-5 py-4 font-mono text-[0.8125rem] leading-6">
          {code}
        </pre>
      </div>
    </div>
  );
}

/** Text over the drawing, which stays readable when the drawing gets small. */
function Place({ at: [x, y], below, children }) {
  return (
    <p
      style={{ left: `${(x / 720) * 100}%`, top: `${((y + below) / 430) * 100}%` }}
      className="absolute -translate-x-1/2 text-center text-sm font-semibold whitespace-nowrap"
    >
      {children}
    </p>
  );
}
