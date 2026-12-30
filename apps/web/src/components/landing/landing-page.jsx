import Link from 'next/link';
import { ApiStatus } from '@/components/api-status';
import { AccessLock } from './access-lock';
import { Lamp } from './lamp';
import { MotionButton, MotionProvider } from './motion';
import { Seal } from './seal';
import { SignInJourney } from './sign-in-journey';
import { Standards } from './standards';
import { TenantWorlds } from './tenant-worlds';
import { TokenLens } from './token-lens';

const LINKS = [
  ['#sign-in', 'Sign-in'],
  ['#tokens', 'Tokens'],
  ['#organizations', 'Organizations'],
  ['#access', 'Access'],
];
const EDGE = 'px-5 sm:px-10 lg:px-16 xl:px-24';

/** As in the machine-readable lines of a passport: 44 characters, `<` for a space. */
const toMachineLine = (text) => text.toUpperCase().replaceAll(' ', '<').padEnd(44, '<');
const MACHINE_LINES = [
  toMachineLine('P<IDENTITYHUB<<KNOW<WHO<IS<ASKING'),
  toMachineLine('OAUTH2<OIDC<SAML2<TOTP<<RS256<ES256<PKCE'),
];

export function LandingPage() {
  return (
    <MotionProvider className="bg-paper text-ink relative isolate overflow-x-clip">
      <Lamp />
      <a
        href="#main"
        className="bg-ink text-paper fixed top-3 left-3 z-50 -translate-y-20 rounded-sm px-4 py-2 font-semibold focus:translate-y-0"
      >
        Skip to the content
      </a>
      <header
        className={`bg-paper/85 fixed inset-x-0 top-0 z-30 flex h-16 items-center gap-8 backdrop-blur-md ${EDGE}`}
      >
        <p className="text-lg font-bold [font-stretch:118%]">IdentityHub</p>
        <nav aria-label="This page" className="hidden gap-7 text-[0.9375rem] md:flex">
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} className="text-ink-soft hover:text-ink py-2">
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <MotionButton />
          <Link
            href="/sign-in"
            className="border-line-strong hover:border-ink inline-flex min-h-10 items-center rounded-sm border px-4 text-[0.9375rem] font-semibold"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main id="main" className="relative">
        <section
          className={`relative flex min-h-dvh flex-col pt-32 pb-10 lg:justify-center lg:pt-16 ${EDGE}`}
        >
          <Seal />
          <div className="relative max-w-3xl">
            <h1 className="text-[clamp(3rem,8.2vw,7.5rem)] leading-[0.95] font-semibold tracking-[-0.035em] [font-stretch:122%]">
              Know who is asking.
            </h1>
            <p className="text-ink-soft mt-8 max-w-lg text-lg leading-relaxed text-pretty sm:text-xl">
              IdentityHub signs people in to your applications, keeps the users of each customer
              apart, and decides what everyone may do.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-x-7 gap-y-4">
              <Link
                href="/dashboard"
                className="bg-engrave-teal text-paper hover:bg-ink inline-flex min-h-12 items-center rounded-sm px-6 font-semibold transition-colors"
              >
                Open the dashboard
              </Link>
              <a
                href="#sign-in"
                className="hover:decoration-engrave-teal decoration-line-strong py-2 font-semibold underline decoration-2 underline-offset-8"
              >
                Watch a sign-in
              </a>
            </div>
          </div>
        </section>

        <Section id="sign-in" title="One sign-in, from the first request to your API">
          <SignInJourney />
        </Section>

        <Section
          id="tokens"
          title="A token you can read, and check"
          text="Point at a claim to find it in the encoded text."
        >
          <TokenLens />
        </Section>

        <section
          id="organizations"
          className={`grid items-center gap-x-16 gap-y-12 py-24 sm:py-36 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] ${EDGE}`}
        >
          <div>
            <Title>Each organization is a closed world</Title>
            <p className="text-ink-soft mt-6 max-w-prose text-lg leading-relaxed">
              The same email address in two organizations is two accounts. Roles, policies and
              connections end at the border.
            </p>
            <p className="mt-5 max-w-prose text-lg leading-relaxed">
              Who asks for a record of another organization is told that it does not exist.
            </p>
          </div>
          <TenantWorlds />
        </section>

        <Section
          id="access"
          title="The answer is no, until everything fits"
          text="Ada wants to rename an application. Change what is true about the request."
        >
          <AccessLock />
        </Section>

        <Section title="What works today">
          <Standards />
          <p className="text-ink-soft mt-8 max-w-prose leading-relaxed">
            Not here yet: passkeys, tokens for machines without a person, webhooks and automatic
            provisioning with SCIM.
          </p>
        </Section>

        <section className={`py-24 sm:py-36 ${EDGE}`}>
          <div className="border-line bg-surface border">
            <div className="flex flex-wrap items-end justify-between gap-10 p-6 sm:p-12">
              <h2 className="max-w-2xl text-4xl leading-[1.02] font-semibold tracking-[-0.03em] text-balance [font-stretch:120%] sm:text-6xl">
                Give your first application an identity
              </h2>
              <Link
                href="/dashboard/applications/new"
                className="bg-engrave-teal text-paper hover:bg-ink inline-flex min-h-12 items-center rounded-sm px-6 font-semibold transition-colors"
              >
                Create an application
              </Link>
            </div>
            <div
              aria-hidden="true"
              className="border-line text-engrave-teal overflow-hidden border-t px-6 py-6 font-mono text-[clamp(0.55rem,2.35vw,1.9rem)] leading-[1.6] whitespace-pre sm:px-12"
            >
              {MACHINE_LINES.map((line) => (
                <p
                  key={line}
                  className="[animation-range:entry_10%_cover_45%] supports-[animation-timeline:view()]:print supports-[animation-timeline:view()]:[animation-timeline:view()]"
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer
        className={`border-line text-ink-soft relative flex flex-wrap items-center justify-between gap-x-10 gap-y-2 border-t py-8 text-[0.9375rem] ${EDGE}`}
      >
        <p>IdentityHub is in development.</p>
        <ApiStatus className="" />
      </footer>
    </MotionProvider>
  );
}

function Title({ children }) {
  return (
    <h2 className="text-4xl leading-[1.04] font-semibold tracking-[-0.03em] text-balance [font-stretch:118%] sm:text-5xl lg:text-6xl">
      {children}
    </h2>
  );
}

function Section({ id, title, text, children }) {
  return (
    <section id={id} className={`py-24 sm:py-36 ${EDGE}`}>
      <div className="mb-12 max-w-4xl sm:mb-16">
        <Title>{title}</Title>
        {text && <p className="text-ink-soft mt-6 text-lg leading-relaxed">{text}</p>}
      </div>
      {children}
    </section>
  );
}
