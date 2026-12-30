import { ERROR_CODES as E } from '@identityhub/shared';
import {
  challengeBody,
  confirmChallengeBody,
  confirmEnrollmentBody,
  enrollmentResponse,
  factorParams,
  factorsResponse,
  recoveryCodesField,
  recoveryCodesResponse,
  stepUpBody,
  stepUpResponse,
  stepUpResultResponse,
  verifyChallengeBody,
} from '../modules/mfa/mfa.schemas.js';

const TAG = 'Second factor';

export const MFA_GUIDE = [
  'A code from an authenticator app (TOTP, RFC 6238), and recovery codes for when the app is lost. The two kinds of accounts have the same endpoints, and nothing in common otherwise: a factor, a challenge or a policy of one never counts for the other.',
  '**Signing in.** When a second factor is needed, signing in returns `mfa` with a challenge instead of tokens. With the step `VERIFY`, send a code to `…/mfa/challenge/verify`. With `ENROLL`, set one up first at `…/mfa/challenge/setup`. A challenge lasts 5 minutes, or 15 for the setup. It works once, and ends after 5 wrong codes.',
  '**Wrong codes.** After 5 in a row the account waits 30 seconds, and twice as long after each further one, up to 15 minutes. All kinds of codes count together.',
  '**Step-up.** Sensitive requests need a proof of who you are from the last 10 minutes, and otherwise answer 403 with `STEP_UP_REQUIRED`. Nothing has happened then. Get a challenge at `…/mfa/step-up`, answer it at `…/mfa/step-up/verify`, and send the same request again.',
  'Passkeys and security keys are not supported yet. Codes can be phished, so no level here claims otherwise.',
].join('\n\n');

/** The steps after the password, for one kind of account. */
export const toChallengeOperations = ({ names, path, extraFields = {}, response, operation }) =>
  [
    {
      operationId: names.verify,
      path: `${path}/verify`,
      summary: 'Sign in with the second factor',
      description:
        'Takes a code from the authenticator app, or a recovery code, and starts the session.',
      body: verifyChallengeBody.safeExtend(extraFields),
      success: { status: 200, description: 'Signed in', schema: response },
      errors: { 401: [E.INVALID_MFA_CHALLENGE, E.INVALID_MFA_CODE] },
    },
    {
      operationId: names.start,
      path: `${path}/setup`,
      summary: 'Set up a required second factor',
      description:
        'For a sign-in whose step is `ENROLL`. Returns the secret for the authenticator app, which is not shown again. Asking again replaces it.',
      body: challengeBody,
      success: { status: 201, description: 'The secret', schema: enrollmentResponse },
      errors: { 401: [E.INVALID_MFA_CHALLENGE] },
    },
    {
      operationId: names.complete,
      path: `${path}/setup/verify`,
      summary: 'Finish the setup and sign in',
      description:
        'Takes the first code from the authenticator app. The second factor counts from then on. Starts the session, and returns the recovery codes once.',
      body: confirmChallengeBody.safeExtend(extraFields),
      success: {
        status: 200,
        description: 'Signed in',
        schema: response.extend({ recoveryCodes: recoveryCodesField }),
      },
      errors: {
        401: [E.INVALID_MFA_CHALLENGE, E.INVALID_MFA_CODE],
        409: [E.MFA_ENROLLMENT_NOT_STARTED],
      },
    },
  ].map(({ errors, ...rest }) => ({
    ...operation,
    ...rest,
    method: 'post',
    tag: TAG,
    errors: { ...errors, 503: [E.SERVICE_UNAVAILABLE] },
  }));

/** Managing one's own second factor, for one kind of account. */
export function toOwnMfaOperations({ suffix, path, operation }) {
  const NEEDS_STEP_UP = { 403: [E.STEP_UP_REQUIRED] };
  const { params } = operation;
  return [
    {
      operationId: `start${suffix}StepUp`,
      method: 'post',
      path: `${path}/step-up`,
      summary: 'Prove again who you are',
      description:
        'Returns a challenge for the current session, and what can answer it: the second factor when there is one, and otherwise the password.',
      success: { status: 201, description: 'The challenge', schema: stepUpResponse },
    },
    {
      operationId: `verify${suffix}StepUp`,
      method: 'post',
      path: `${path}/step-up/verify`,
      summary: 'Answer the challenge',
      description:
        'Only in the session that asked. The session then counts as recently proved, and nothing else changes: send the refused request again.',
      body: stepUpBody,
      success: { status: 200, description: 'Proved', schema: stepUpResultResponse },
      errors: { 401: [E.INVALID_MFA_CHALLENGE, E.INVALID_MFA_CODE] },
    },
    {
      operationId: `list${suffix}Factors`,
      method: 'get',
      path: `${path}/factors`,
      summary: 'List your second factors',
      description: 'Never contains a secret or a recovery code.',
      success: { status: 200, description: 'What is set up', schema: factorsResponse },
    },
    {
      operationId: `delete${suffix}Factor`,
      method: 'delete',
      path: `${path}/factors/{factorId}`,
      summary: 'Remove a second factor',
      description:
        'Also deletes the recovery codes, and ends your other sessions. Refused when a policy requires a second factor. Setting up a new one replaces the old one instead.',
      params: params ? params.extend(factorParams.shape) : factorParams,
      success: { status: 204, description: 'Removed' },
      errors: {
        ...NEEDS_STEP_UP,
        409: [E.MFA_REQUIRED_BY_POLICY],
        ...(params && { 404: [E.NOT_FOUND] }),
      },
    },
    {
      operationId: `enroll${suffix}`,
      method: 'post',
      path: `${path}/enroll/totp`,
      summary: 'Set up an authenticator app',
      description:
        'Returns the secret, as text, as an address and as a QR code. It is not shown again. Nothing changes until a code from the app is accepted, within 15 minutes.',
      success: { status: 201, description: 'The secret', schema: enrollmentResponse },
      errors: NEEDS_STEP_UP,
    },
    {
      operationId: `confirm${suffix}`,
      method: 'post',
      path: `${path}/enroll/totp/verify`,
      summary: 'Finish the setup',
      description:
        'Takes the first code from the app. The second factor counts from then on, and replaces the one before. Returns new recovery codes once, and ends your other sessions.',
      body: confirmEnrollmentBody,
      success: { status: 200, description: 'Set up', schema: recoveryCodesResponse },
      errors: {
        ...NEEDS_STEP_UP,
        401: [E.INVALID_MFA_CODE],
        409: [E.MFA_ENROLLMENT_NOT_STARTED],
      },
    },
    {
      operationId: `regenerate${suffix}RecoveryCodes`,
      method: 'post',
      path: `${path}/recovery-codes/regenerate`,
      summary: 'Get new recovery codes',
      description: 'Returned once. All earlier ones stop working.',
      success: { status: 200, description: 'The new codes', schema: recoveryCodesResponse },
      errors: { ...NEEDS_STEP_UP, 404: [E.NOT_FOUND] },
    },
    {
      operationId: `disable${suffix}`,
      method: 'post',
      path: `${path}/disable`,
      summary: 'Turn the second factor off',
      description: 'The same as removing the only second factor.',
      success: { status: 204, description: 'Turned off' },
      errors: { ...NEEDS_STEP_UP, 404: [E.NOT_FOUND], 409: [E.MFA_REQUIRED_BY_POLICY] },
    },
  ].map((entry) => ({ ...operation, ...entry, tag: TAG }));
}
