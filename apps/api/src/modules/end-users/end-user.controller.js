import { toPage } from '../../lib/pagination.js';
import {
  toEndUserIdentityResponse,
  toEndUserResponse,
  toEndUserSessionResponse,
  toEndUserSummary,
} from './end-user.schemas.js';

export function createEndUserController({
  endUserService,
  endUserIdentityService,
  endUserSessionService,
}) {
  return {
    async create(req, res) {
      const { params, body } = req.valid;
      const result = await endUserService.create({ auth: req.auth, ...params, fields: body });
      res
        .status(201)
        .location(`${req.baseUrl}/${result.endUser.id}`)
        .json(toEndUserResponse(result));
    },

    async list(req, res) {
      const { params, query } = req.valid;
      const endUsers = await endUserService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(endUsers, query.limit, toEndUserSummary));
    },

    async get(req, res) {
      const result = await endUserService.get({ auth: req.auth, ...req.valid.params });
      res.json(toEndUserResponse(result));
    },

    async update(req, res) {
      const { params, body } = req.valid;
      const result = await endUserService.update({ auth: req.auth, ...params, changes: body });
      res.json(toEndUserResponse(result));
    },

    async suspend(req, res) {
      const result = await endUserService.suspend({ auth: req.auth, ...req.valid.params });
      res.json(toEndUserResponse(result));
    },

    async reactivate(req, res) {
      const result = await endUserService.reactivate({ auth: req.auth, ...req.valid.params });
      res.json(toEndUserResponse(result));
    },

    async resetMfa(req, res) {
      await endUserService.resetMfa({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },

    async remove(req, res) {
      await endUserService.remove({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },

    async listSessions(req, res) {
      const { params, query } = req.valid;
      const sessions = await endUserSessionService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(sessions, query.limit, toEndUserSessionResponse));
    },

    async revokeSession(req, res) {
      await endUserSessionService.revoke({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },

    async revokeAllSessions(req, res) {
      const input = { auth: req.auth, ...req.valid.params };
      res.json({ revokedSessions: await endUserSessionService.revokeAll(input) });
    },

    async listIdentities(req, res) {
      const { params, query } = req.valid;
      const identities = await endUserIdentityService.list({
        auth: req.auth,
        ...params,
        ...query,
      });
      res.json(toPage(identities, query.limit, toEndUserIdentityResponse));
    },

    async addIdentity(req, res) {
      const { params, body } = req.valid;
      const identity = await endUserIdentityService.add({ auth: req.auth, ...params, ...body });
      res.status(201).json(toEndUserIdentityResponse(identity));
    },

    async removeIdentity(req, res) {
      await endUserIdentityService.remove({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },
  };
}
