'use client';

import { useState } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { SelectField } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { ClientSecretDialog } from './client-secret-dialog';

const OVERLAPS = [
  { value: '86400', label: '1 day' },
  { value: '604800', label: '7 days' },
  { value: '3600', label: '1 hour' },
  { value: '0', label: 'Not at all: it stops working now' },
];

/**
 * The dialogs to create, rotate and remove a client secret.
 *
 * @param action 'create', 'rotate', 'remove' or null.
 * @param onChanged Gets the application as it is afterwards.
 */
export function SecretActions({ application, action, onClose, onChanged }) {
  const { api } = useOrganization();
  const toast = useToast();
  const [created, setCreated] = useState(null);

  async function create(body) {
    const result = await api.applications.createSecret(application.id, body);
    setCreated({ secret: result.clientSecret, application: result.application });
  }

  return (
    <>
      <ConfirmDialog
        isOpen={action === 'create'}
        onClose={onClose}
        isDestructive={false}
        title={`Create a client secret for ${application.name}?`}
        confirmLabel="Create secret"
        onConfirm={() => create()}
      >
        It is shown once. Have a safe place for it ready, such as the secret store of your server.
      </ConfirmDialog>
      <FormDialog
        isOpen={action === 'rotate'}
        onClose={onClose}
        title={`Rotate the client secret of ${application.name}`}
        description="Creates a new secret. Until you have put it on your server, the current one can go on working."
        submitLabel="Rotate secret"
        fields={['previousExpiresInSeconds']}
        onSubmit={(form) => create({ previousExpiresInSeconds: Number(form.get('overlap')) })}
      >
        <SelectField label="Keep the current secret for" name="overlap" options={OVERLAPS} />
      </FormDialog>
      <ConfirmDialog
        isOpen={action === 'remove'}
        onClose={onClose}
        title={`Remove the client secret of ${application.name}?`}
        confirmLabel="Remove secret"
        onConfirm={async () => {
          await api.applications.removeSecret(application.id);
          toast('Client secret removed');
          onChanged(await api.applications.get(application.id));
        }}
      >
        The application can no longer get tokens, so nobody can sign in to it until it has a new
        one.
      </ConfirmDialog>
      {created && (
        <ClientSecretDialog
          {...created}
          onClose={() => {
            setCreated(null);
            onChanged(created.application);
          }}
        />
      )}
    </>
  );
}
