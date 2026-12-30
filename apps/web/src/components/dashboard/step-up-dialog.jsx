'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { Problem } from '@/components/ui/problem';
import { Loaded } from '@/components/ui/states';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { account } from '@/lib/account-api';

const METHODS = {
  TOTP: {
    label: '6-digit code',
    hint: 'From your authenticator app.',
    switchLabel: 'Use the authenticator app',
    input: { inputMode: 'numeric', autoComplete: 'one-time-code' },
    toBody: (value) => ({ totpCode: value.replace(/\s/g, '') }),
  },
  RECOVERY_CODE: {
    label: 'Recovery code',
    hint: 'Each works once.',
    switchLabel: 'Use a recovery code',
    input: { autoCapitalize: 'none', spellCheck: false },
    toBody: (value) => ({ recoveryCode: value }),
  },
  PASSWORD: {
    label: 'Password',
    switchLabel: 'Use your password',
    input: { type: 'password', autoComplete: 'current-password' },
    toBody: (value) => ({ password: value }),
  },
};

/** Opens when the API wants recent proof of who is asking. */
export function StepUpDialog({ onFinish }) {
  const challenge = useQuery('step-up', () => account.stepUp.start());
  return (
    <Dialog
      isOpen
      onClose={() => onFinish(false)}
      title="Confirm that it is you"
      description="This change affects how people sign in, so it needs a recent proof. It then counts for 10 minutes."
    >
      <Loaded query={challenge} lines={2}>
        {(data) => (
          <StepUpForm
            key={data.challengeToken}
            challenge={data}
            onFinish={onFinish}
            onExpired={challenge.reload}
          />
        )}
      </Loaded>
    </Dialog>
  );
}

function StepUpForm({ challenge, onFinish, onExpired }) {
  const [method, setMethod] = useState(challenge.methods[0]);
  const [value, setValue] = useState('');
  const { label, hint, input, toBody } = METHODS[method];
  const { run, isPending, problem, reset } = useAction(async () => {
    try {
      await account.stepUp.verify({ challengeToken: challenge.challengeToken, ...toBody(value) });
    } catch (err) {
      if (err.code === 'INVALID_MFA_CHALLENGE') onExpired();
      throw err;
    }
  });

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        // React events also reach the form that opened this dialog.
        event.stopPropagation();
        if (await run()) onFinish(true);
        else setValue('');
      }}
      className="space-y-4"
    >
      <Problem problem={problem} />
      <TextField
        key={method}
        label={label}
        hint={hint}
        required
        autoFocus
        value={value}
        onChange={(event) => setValue(event.target.value)}
        {...input}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {challenge.methods
            .filter((other) => other !== method)
            .map((other) => (
              <Button
                key={other}
                variant="quiet"
                onClick={() => {
                  setMethod(other);
                  setValue('');
                  reset();
                }}
              >
                {METHODS[other].switchLabel}
              </Button>
            ))}
        </div>
        <Button type="submit" variant="primary" isPending={isPending}>
          Confirm
        </Button>
      </div>
    </form>
  );
}
