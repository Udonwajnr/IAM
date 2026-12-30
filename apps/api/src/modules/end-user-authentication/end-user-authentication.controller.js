import { getRequestContext } from '../../lib/request-context.js';
import { toChallengeResponse, toEnrollmentResponse } from '../mfa/mfa.schemas.js';
import { toTokenResponse } from '../authentication/authentication.schemas.js';
import {
  toEndUserAccessResponse,
  toEndUserLoginResponse,
  toEndUserProfileResponse,
  toPublicProfileResponse,
} from './end-user-authentication.schemas.js';

export function createEndUserAuthenticationController({ endUserAuthenticationService, mfaSignIn }) {
  return {
    async register(req, res) {
      const { params, body } = req.valid;
      const { email, password, ...profile } = body;
      const endUser = await endUserAuthenticationService.register({
        context: params,
        email,
        password,
        profile,
        request: getRequestContext(req),
      });
      res.status(201).json(toEndUserProfileResponse(endUser));
    },

    async login(req, res) {
      const { params, body } = req.valid;
      const result = await endUserAuthenticationService.login({
        context: params,
        ...body,
        request: getRequestContext(req),
      });
      const { challenge } = result;
      res.json(challenge ? toChallengeResponse(challenge) : toEndUserLoginResponse(result));
    },

    /** The step after the password. See mfa-sign-in.routes.js. */
    mfa: {
      async verify(req, res) {
        const { challengeToken, ...code } = req.valid.body;
        const { account: endUser, tokens } = await mfaSignIn.verify({
          challengeToken,
          code,
          context: req.valid.params,
          request: getRequestContext(req),
        });
        res.json(toEndUserLoginResponse({ endUser, tokens }));
      },
      async startEnrollment(req, res) {
        const started = await mfaSignIn.startEnrollment({
          ...req.valid.body,
          context: req.valid.params,
          request: getRequestContext(req),
        });
        res.status(201).json(toEnrollmentResponse(started));
      },
      async confirmEnrollment(req, res) {
        const {
          account: endUser,
          tokens,
          recoveryCodes,
        } = await mfaSignIn.confirmEnrollment({
          ...req.valid.body,
          context: req.valid.params,
          request: getRequestContext(req),
        });
        res.json({ ...toEndUserLoginResponse({ endUser, tokens }), recoveryCodes });
      },
    },

    async refresh(req, res) {
      const { params, body } = req.valid;
      const tokens = await endUserAuthenticationService.refresh({
        context: params,
        refreshToken: body.refreshToken,
        request: getRequestContext(req),
      });
      res.json(toTokenResponse(tokens));
    },

    async getAccess(req, res) {
      const access = await endUserAuthenticationService.getAccess({ endUser: req.endUser });
      res.json(toEndUserAccessResponse(access));
    },

    async getProfile(req, res) {
      const { endUserId } = req.valid.params;
      const { endUser } = req;
      const profile = await endUserAuthenticationService.getProfile({ endUser, endUserId });
      res.json(toPublicProfileResponse(profile));
    },

    getCurrent(req, res) {
      res.json(toEndUserProfileResponse(req.endUser.profile));
    },
  };
}
