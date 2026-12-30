'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, FormDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { DetailList, Panel } from '@/components/ui/panel';
import { Problem, problemOf } from '@/components/ui/problem';
import { SecretDialog } from '@/components/ui/secret-dialog';
import { EmptyState, Loaded } from '@/components/ui/states';
import { Time } from '@/components/ui/time';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { account } from '@/lib/account-api';

export function SecondFactor() {
  const toast = useToast();
  const status = useQuery('mfa', (signal) => account.mfa.get({ signal }));
  // What the API gave out: the setup, or recovery codes. Shown once.
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const [open, setOpen] = useState(null);
  const enroll = useAction(async () => setSetup(await account.mfa.enroll()));

  return (
    <Panel
      title="Second factor"
      description="A code from an app on your phone, besides your password. Then a stolen password is not enough."
      isFlush={status.data?.factors.length === 0}
    >
      <Loaded query={status} lines={3}>
        {({ factors, recoveryCodesLeft, isRequired }) =>
          factors.length === 0 ? (
            <>
              <EmptyState
                title="Not set up"
                action={
                  <Button
                    variant="primary"
                    isPending={enroll.isPending}
                    onClick={() => enroll.run()}
                  >
                    Set up authenticator app
                  </Button>
                }
              >
                Works with Google Authenticator, Microsoft Authenticator, 1Password and other apps
                for one-time codes.
              </EmptyState>
              <div className="px-5 pb-5 empty:hidden">
                {enroll.problem && <Problem problem={enroll.problem} />}
              </div>
            </>
          ) : (
            <div className="space-y-6">
              <DetailList
                items={[
                  {
                    label: 'Authenticator app',
                    value: (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Badge tone="positive" hasDot>
                          Set up
                        </Badge>
                        <span>
                          <Time value={factors[0].createdAt} />
                        </span>
                      </span>
                    ),
                  },
                  { label: 'Last used', value: <Time value={factors[0].lastUsedAt} /> },
                  {
                    label: 'Recovery codes left',
                    value:
                      recoveryCodesLeft > 2
                        ? recoveryCodesLeft
                        : `${recoveryCodesLeft}. Create new ones before they run out.`,
                  },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setOpen('codes')}>Create new recovery codes</Button>
                {!isRequired && (
                  <Button onClick={() => setOpen('disable')}>Remove second factor</Button>
                )}
              </div>
              {isRequired && (
                <p className="text-ink-soft text-sm">
                  One of your organizations requires it, so it cannot be removed.
                </p>
              )}
            </div>
          )
        }
      </Loaded>
      <FormDialog
        isOpen={setup !== null}
        onClose={() => setSetup(null)}
        title="Set up an authenticator app"
        submitLabel="Finish setup"
        fields={['totpCode']}
        onSubmit={async (form) => {
          const { recoveryCodes } = await account.mfa.confirm(
            form.get('totpCode').replace(/\s/g, ''),
          );
          setCodes(recoveryCodes);
        }}
      >
        {(problem) => setup && <SetupFields setup={setup} problem={problem} />}
      </FormDialog>
      {codes && (
        <SecretDialog
          title="Save your recovery codes"
          description="If you lose your phone, one of these lets you sign in instead. Each works once. They cannot be shown again."
          label="Recovery codes"
          values={codes}
          savedLabel="I have saved my recovery codes"
          onClose={() => {
            setCodes(null);
            status.reload();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={open === 'codes'}
        onClose={() => setOpen(null)}
        title="Create new recovery codes?"
        confirmLabel="Create new codes"
        onConfirm={async () => setCodes((await account.mfa.regenerateCodes()).recoveryCodes)}
      >
        The ones you have stop working at once.
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={open === 'disable'}
        onClose={() => setOpen(null)}
        title="Remove your second factor?"
        confirmLabel="Remove second factor"
        onConfirm={async () => {
          await account.mfa.disable();
          toast('Second factor removed');
          status.reload();
        }}
      >
        Your password alone is then enough to sign in as you. Your recovery codes stop working.
      </ConfirmDialog>
    </Panel>
  );
}

const inGroups = (secret) => secret.replace(/.{4}(?=.)/g, '$& ');

const SetupFields = ({ setup, problem }) => (
  <>
    <div className="flex flex-wrap items-start gap-5">
      {/* eslint-disable-next-line @next/next/no-img-element -- Made for this person, and kept out of every cache. */}
      <img
        src={`data:image/svg+xml,${encodeURIComponent(setup.qrCodeSvg)}`}
        alt="QR code for your authenticator app"
        width={176}
        height={176}
        // Cameras need dark on light, in the dark theme too.
        className="border-line rounded-md border bg-white p-2"
      />
      <div className="min-w-0 flex-1 basis-48 text-sm leading-relaxed">
        <p>Scan this with the app, or type the key into it:</p>
        <p className="mt-2 font-mono [overflow-wrap:anywhere] select-all">
          {inGroups(setup.secret)}
        </p>
      </div>
    </div>
    <TextField
      label="6-digit code"
      name="totpCode"
      hint="The one the app shows now."
      required
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\s*[0-9]{3}\s?[0-9]{3}\s*"
      title="6 digits"
      error={problemOf(problem, 'totpCode')}
    />
  </>
);
