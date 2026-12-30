import Link from 'next/link';
import { Guilloche } from '@/components/guilloche';

/** Around the pages for people who are not signed in to IdentityHub yet. */
export function PublicFrame({ children }) {
  return (
    <main className="relative min-h-dvh overflow-hidden px-6 pt-8 pb-16 sm:px-12 sm:pt-10 lg:px-20">
      <Guilloche className="absolute top-1/2 -right-[20vw] hidden w-[54vw] -translate-y-1/2 lg:block" />
      <Link href="/" className="relative text-xl font-bold [font-stretch:118%]">
        IdentityHub
      </Link>
      <div className="relative mt-12 max-w-md sm:mt-20">{children}</div>
    </main>
  );
}
