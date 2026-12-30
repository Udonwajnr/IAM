'use client';

import { useState } from 'react';
import { braid } from './geometry';

const ISSUED = 1798646400;
/** The claims of an ID token, in the order in which IdentityHub writes them. */
const CLAIMS = [
  [
    'auth_time',
    ISSUED - 42,
    'When the person last proved who they are. Not when the token was made.',
  ],
  [
    'amr',
    ['pwd', 'otp', 'mfa'],
    'How they did it. A second factor is named only when there was one.',
  ],
  [
    'nonce',
    'n-0S6_WzA2Mj',
    'Ties the token to the request of this browser, so that it cannot be replayed.',
  ],
  ['iss', 'https://id.example.com', 'Who issued it. Your library compares it exactly.'],
  ['sub', '7b1f0c52-3a7e-4d55', 'The person. It never changes, unlike an email address.'],
  ['aud', '0f6c2d1e-client', 'The application it is for. Others have to refuse it.'],
  ['iat', ISSUED, 'When it was issued.'],
  ['exp', ISSUED + 300, 'It is over after five minutes.'],
];
const toBase64Url = (text) =>
  btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

const HEADER = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k-2026-12' }));
const members = CLAIMS.map(([name, value]) => `"${name}":${JSON.stringify(value)}`);
const PAYLOAD = toBase64Url(`{${members.join(',')}}`);

/** Which characters of the encoded payload hold a claim: 3 bytes make 4 characters. */
const SPANS = members.map((member, index) => {
  const start = 1 + members.slice(0, index).reduce((sum, { length }) => sum + length + 1, 0);
  return [Math.floor((start * 4) / 3), Math.ceil(((start + member.length) * 4) / 3)];
});
const SIGNATURE = braid(7, { a: [0, 24], b: [600, 24], amplitude: 17, waves: 9, points: 240 });

/** An encoded ID token in which one can see where each claim is. */
export function TokenLens() {
  const [chosen, setChosen] = useState(4);
  const [from, to] = SPANS[chosen];
  return (
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2">
      <div className="min-w-0">
        <p
          aria-hidden="true"
          className="font-mono text-base leading-8 [overflow-wrap:anywhere] sm:text-lg sm:leading-9"
        >
          <span className="text-lamp">{HEADER}.</span>
          <span className="text-ink-soft">{PAYLOAD.slice(0, from)}</span>
          <span className="bg-teal-wash text-engrave-teal [text-shadow:0_0_18px_var(--color-engrave-teal)]">
            {PAYLOAD.slice(from, to)}
          </span>
          <span className="text-ink-soft">{PAYLOAD.slice(to)}</span>
          <span className="text-lamp">.</span>
        </p>
        <svg
          aria-hidden="true"
          viewBox="0 0 600 48"
          preserveAspectRatio="none"
          className="stroke-engrave-rose mt-3 h-12 w-full"
        >
          {SIGNATURE.map((d) => (
            <path key={d} d={d} fill="none" strokeWidth="1.1" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <p className="text-ink-soft mt-3 max-w-prose leading-relaxed">
          <span className="text-engrave-rose font-semibold">The signature.</span> Anyone can read
          the rest. Only this makes it true, so check it before you believe a word.
        </p>
      </div>
      <ul className="border-line border-t">
        {CLAIMS.map(([name, value, meaning], index) => {
          const isChosen = index === chosen;
          return (
            <li key={name} className="border-line border-b">
              <button
                type="button"
                aria-pressed={isChosen}
                onClick={() => setChosen(index)}
                onPointerEnter={() => setChosen(index)}
                onFocus={() => setChosen(index)}
                className="grid w-full grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 py-3 text-left"
              >
                <span
                  className={`font-mono text-sm leading-6 ${isChosen ? 'text-engrave-teal' : 'text-ink'}`}
                >
                  {name}
                </span>
                <span>
                  <span className="text-ink-soft block truncate font-mono text-sm leading-6">
                    {JSON.stringify(value)}
                  </span>
                  <span
                    className={`block text-[0.9375rem] leading-relaxed ${isChosen ? 'text-ink' : 'text-ink-soft'}`}
                  >
                    {meaning}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
