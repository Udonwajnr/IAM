import { z } from 'zod';
import { timestamp } from '../../lib/schemas.js';
import { currentPasswordInput } from '../authentication/password-policy.js';
import { TOTP_CODE_PATTERN } from './totp.js';

export const totpCodeInput = z
  .string()
  .trim()
  .regex(TOTP_CODE_PATTERN, 'Must be 6 digits')
  .describe('From the authenticator app.');
const recoveryCodeInput = z.string().min(1).max(50).describe('Works once.');
/** Bounded, but not checked further: anything unknown gets the same 401. */
const challengeTokenInput = z.string().min(1).max(100);

/** Fields for a second factor. Use with `hasOneCode`. */
export const codeFields = {
  totpCode: totpCodeInput.optional(),
  recoveryCode: recoveryCodeInput.optional(),
};
export const hasOneCode = [
  ({ totpCode, recoveryCode }) => (totpCode === undefined) !== (recoveryCode === undefined),
  'Give either totpCode or recoveryCode',
];

export const challengeBody = z.strictObject({ challengeToken: challengeTokenInput });
export const verifyChallengeBody = z
  .strictObject({ ...challengeBody.shape, ...codeFields })
  .refine(...hasOneCode);
export const confirmChallengeBody = z.strictObject({
  ...challengeBody.shape,
  totpCode: totpCodeInput,
});

export const challengeResponse = z.strictObject({
  mfa: z.strictObject({
    challengeToken: z
      .string()
      .describe('For the next step only. It is not an access token, and nothing else accepts it.'),
    step: z
      .enum(['VERIFY', 'ENROLL'])
      .describe('`ENROLL` when a second factor is required and there is none yet.'),
    methods: z.array(z.enum(['TOTP', 'RECOVERY_CODE'])),
    expiresAt: timestamp,
  }),
});
export const toChallengeResponse = ({ token, purpose, expiresAt }) => {
  const isEnrollment = purpose === 'ENROLLMENT';
  return {
    mfa: {
      challengeToken: token,
      step: isEnrollment ? 'ENROLL' : 'VERIFY',
      methods: isEnrollment ? ['TOTP'] : ['TOTP', 'RECOVERY_CODE'],
      expiresAt,
    },
  };
};

export const enrollmentResponse = z.strictObject({
  factorId: z.uuid(),
  secret: z.string().describe('For typing by hand. Not shown again.'),
  otpauthUri: z.string().describe('What the QR code contains, with the secret in it.'),
  qrCodeSvg: z.string(),
});
export const toEnrollmentResponse = ({ factor, secret, otpauthUri, qrCodeSvg }) => ({
  factorId: factor.id,
  secret,
  otpauthUri,
  qrCodeSvg,
});

export const recoveryCodesField = z
  .array(z.string())
  .describe('Each works once, instead of a code from the app. Not shown again.');

export const factorParams = z.object({ factorId: z.uuid() });
export const confirmEnrollmentBody = z.strictObject({ totpCode: totpCodeInput });
export const recoveryCodesResponse = z.strictObject({ recoveryCodes: recoveryCodesField });

export const stepUpBody = z
  .strictObject({
    ...challengeBody.shape,
    ...codeFields,
    password: currentPasswordInput.optional().describe('Only without a second factor.'),
  })
  .refine(
    ({ challengeToken: _token, ...codes }) =>
      Object.values(codes).filter((value) => value !== undefined).length === 1,
    'Give exactly one of totpCode, recoveryCode and password',
  );
export const stepUpResponse = z.strictObject({
  challengeToken: z.string(),
  methods: z.array(z.enum(['TOTP', 'RECOVERY_CODE', 'PASSWORD'])),
  expiresAt: timestamp,
});
export const toStepUpResponse = ({ token, methods, expiresAt }) => ({
  challengeToken: token,
  methods,
  expiresAt,
});
export const stepUpResultResponse = z.strictObject({
  validUntil: timestamp.describe('Until then, sensitive requests of this session are accepted.'),
});

export const factorsResponse = z.strictObject({
  factors: z.array(
    z.strictObject({
      id: z.uuid(),
      type: z.enum(['TOTP']),
      createdAt: timestamp,
      lastUsedAt: timestamp.nullable(),
    }),
  ),
  recoveryCodesLeft: z.int(),
  isRequired: z.boolean().describe('Whether a policy requires a second factor.'),
});
export const toFactorsResponse = ({ factors, recoveryCodesLeft, isRequired }) => ({
  factors: factors.map(({ id, type, createdAt, lastUsedAt }) => ({
    id,
    type,
    createdAt,
    lastUsedAt,
  })),
  recoveryCodesLeft,
  isRequired,
});
