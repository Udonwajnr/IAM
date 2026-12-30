import { ringPath } from './geometry';

/** What works today. Each has its own small engraving, drawn again on hover. */
const ROWS = [
  {
    name: 'OAuth 2.0',
    text: 'Authorization code with PKCE for web, single-page and native applications. Refresh tokens change on every use.',
    draw: 'M4 40H28M52 40H76M40 28a12 12 0 1 0 .1 0M22 34l6 6l-6 6M70 34l6 6l-6 6',
  },
  {
    name: 'OpenID Connect',
    text: 'Signed ID tokens, UserInfo and discovery, so the library you already use configures itself.',
    draw: ringPath({ x: 40, y: 40, radius: 24, amplitude: 9, lobes: 5 }),
  },
  {
    name: 'Company sign-in',
    text: 'SAML 2.0 and OpenID Connect connections for each organization, with verified email domains.',
    draw: 'M8 70V30l20-12v52M28 70V10h28v60M56 70V34h16v36M36 22h12M36 36h12M36 50h12M4 70h72',
  },
  {
    name: 'Second factor',
    text: 'Authenticator apps and recovery codes. An organization can require them, and applications cannot weaken that.',
    draw: 'M24 6h32v68H24zM34 66h12M32 30l6 7l12-14M32 50h16',
  },
  {
    name: 'Roles and policies',
    text: 'Roles say what someone can do. Policies say when. You can test a decision before you activate it.',
    draw: 'M40 6L70 18V40C70 58 56 70 40 75C24 70 10 58 10 40V18ZM26 40l10 10l19-21',
  },
  {
    name: 'Audit log and alerts',
    text: 'Who did what, from where and with which result. Search it, export it, and get told about attacks.',
    draw: 'M4 40H20L27 18L38 64L48 28L54 40H76',
  },
];

export function Standards() {
  return (
    <ul>
      {ROWS.map(({ name, text, draw }) => (
        <li
          key={name}
          className="group border-line grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-6 gap-y-2 border-t py-7 last:border-b md:grid-cols-[4.5rem_minmax(0,5fr)_minmax(0,6fr)] md:gap-x-10"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 80 80"
            className="stroke-line-strong group-hover:stroke-engrave-teal row-span-2 w-full transition-colors duration-300 md:row-span-1"
          >
            <path
              d={draw}
              pathLength="1"
              fill="none"
              strokeWidth="2"
              strokeLinejoin="round"
              className="group-hover:engrave"
            />
          </svg>
          <h3 className="text-2xl font-semibold tracking-tight transition-[font-stretch] duration-500 [font-stretch:104%] group-hover:[font-stretch:125%] sm:text-3xl">
            {name}
          </h3>
          <p className="text-ink-soft col-start-2 max-w-prose leading-relaxed md:col-start-3">
            {text}
          </p>
        </li>
      ))}
    </ul>
  );
}
