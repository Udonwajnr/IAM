import { LandingPage } from '@/components/landing/landing-page';

export const metadata = {
  title: { absolute: 'IdentityHub: know who is asking' },
  description:
    'Sign-in, single sign-on and access control for your applications, with OAuth 2.0, OpenID Connect and SAML.',
};

export default function HomePage() {
  return <LandingPage />;
}
