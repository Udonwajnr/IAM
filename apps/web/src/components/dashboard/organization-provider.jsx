'use client';

import { createContext, Fragment, useContext, useMemo, useState } from 'react';
import { useQuery } from '@/hooks/use-query';
import { organizations } from '@/lib/account-api';
import { createOrganizationApi } from '@/lib/organization-api';
import { FullPageMessage } from './full-page-message';
import { FirstOrganization } from './new-organization';

const OrganizationContext = createContext(null);
const STORAGE_KEY = 'identityhub.organization';
const PAGE_SIZE = 100;

/**
 * The organization that the dashboard is about: `{ organization, api, can, … }`.
 * `can('members:update')` says what the API would allow by role. It hides what
 * would be refused. It is not what protects it.
 */
export const useOrganization = () => useContext(OrganizationContext);

/** Only an ID. This tab first, so that two tabs can be in two organizations. */
const readChoice = () => sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY);

export function storeChoice(id) {
  sessionStorage.setItem(STORAGE_KEY, id);
  localStorage.setItem(STORAGE_KEY, id);
}

async function loadAll(signal) {
  const choice = readChoice();
  const { data, nextCursor } = await organizations.list({ limit: PAGE_SIZE }, { signal });
  // It may be on a later page, or not be theirs any more.
  if (nextCursor && choice && !data.some(({ id }) => id === choice)) {
    const chosen = await organizations.get(choice, { signal }).catch(() => null);
    signal.throwIfAborted();
    if (chosen) data.unshift(chosen);
  }
  return { data, nextCursor };
}

export function OrganizationProvider({ children }) {
  const [chosenId, setChosenId] = useState(readChoice);
  const query = useQuery('organizations', loadAll);
  const all = query.data?.data;
  const organization = all?.find(({ id }) => id === chosenId) ?? all?.[0];
  const { reload, setData } = query;
  const nextCursor = query.data?.nextCursor ?? null;

  const value = useMemo(() => {
    if (!organization) return null;
    const permissions = new Set(organization.membership.permissions);
    const choose = (id) => {
      storeChoice(id);
      setChosenId(id);
    };
    return {
      organization,
      organizations: all,
      api: createOrganizationApi(organization.id),
      can: (permission) => permissions.has(permission),
      choose,
      /** Adds one that was just created or joined, and goes there. */
      add(added) {
        setData({ data: [added, ...all.filter(({ id }) => id !== added.id)], nextCursor });
        choose(added.id);
      },
      /** After a change to it, or to one's own roles. */
      replace: (changed) =>
        setData({ data: all.map((one) => (one.id === changed.id ? changed : one)), nextCursor }),
      reload,
      loadMore:
        nextCursor &&
        (async () => {
          const next = await organizations.list({ limit: PAGE_SIZE, cursor: nextCursor });
          const known = new Set(all.map(({ id }) => id));
          setData({
            data: [...all, ...next.data.filter(({ id }) => !known.has(id))],
            nextCursor: next.nextCursor,
          });
        }),
    };
  }, [organization, all, nextCursor, reload, setData]);

  if (query.error && !all) {
    return (
      <FullPageMessage
        title="Your organizations could not be loaded"
        action={{ label: 'Try again', onClick: reload }}
      >
        {query.error.message}
      </FullPageMessage>
    );
  }
  if (!all) return <FullPageMessage isLoading title="Loading your organizations" />;
  if (!value) {
    return (
      <FirstOrganization
        onCreated={(created) => {
          storeChoice(created.id);
          setData({ data: [created], nextCursor: null });
        }}
      />
    );
  }
  return (
    <OrganizationContext value={value}>
      {/* Starts every page afresh, so that nothing of one organization is shown in another. */}
      <Fragment key={organization.id}>{children}</Fragment>
    </OrganizationContext>
  );
}
