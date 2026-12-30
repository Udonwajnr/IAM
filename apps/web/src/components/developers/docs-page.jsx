'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { EmptyState, Loaded } from '@/components/ui/states';
import { TextLink } from '@/components/ui/button';
import { useQuery } from '@/hooks/use-query';
import { API_URL, getProviderMetadata } from '@/lib/api';
import { GUIDES } from './guides';

const TRAIL = [{ href: '/dashboard/developers/docs', label: 'Documentation' }];

export function DocsPage() {
  return (
    <>
      <PageHeader
        title="Documentation"
        description="How to connect your applications with IdentityHub."
      />
      <Panel isFlush>
        <ul className="divide-line divide-y">
          {Object.entries(GUIDES).map(([slug, { title, description }]) => (
            <li key={slug} className="px-5 py-4 text-sm">
              <Link
                href={`/dashboard/developers/docs/${slug}`}
                className="font-semibold underline-offset-4 hover:underline"
              >
                {title}
              </Link>
              <p className="text-ink-soft mt-0.5">{description}</p>
            </li>
          ))}
          <li className="px-5 py-4 text-sm">
            <TextLink href={`${API_URL}/api/docs`}>API reference</TextLink>
            <p className="text-ink-soft mt-0.5">
              Every endpoint with its parameters, answers and errors, from the running API.
            </p>
          </li>
        </ul>
      </Panel>
    </>
  );
}

export function GuidePage({ slug }) {
  const guide = Object.hasOwn(GUIDES, slug) ? GUIDES[slug] : null;
  const provider = useQuery('provider', (signal) => getProviderMetadata({ signal }));
  if (!guide) {
    return (
      <>
        <PageHeader title="Guide" trail={TRAIL} />
        <Panel isFlush>
          <EmptyState title="There is no such guide" />
        </Panel>
      </>
    );
  }
  const { title, description, Content } = guide;
  return (
    <>
      <PageHeader title={title} description={description} trail={TRAIL} />
      <Loaded query={provider} lines={8}>
        {({ issuer }) => (
          <article className="max-w-[72ch] space-y-10 text-[0.9375rem] leading-relaxed">
            <Content issuer={issuer} />
          </article>
        )}
      </Loaded>
    </>
  );
}
