import { toPage } from '../../lib/pagination.js';
import { toRoleResponse, toWholePage } from '../roles/role.schemas.js';
import { toMemberAccountResponse, toMemberResponse } from './membership.schemas.js';

export function createMembershipController({ membershipService }) {
  return {
    async list(req, res) {
      const { params, query } = req.valid;
      const members = await membershipService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(members, query.limit, toMemberResponse));
    },

    async get(req, res) {
      const member = await membershipService.get({ auth: req.auth, ...req.valid.params });
      res.json(toMemberResponse(member));
    },

    async getAccount(req, res) {
      const account = await membershipService.getAccount({ auth: req.auth, ...req.valid.params });
      res.json(toMemberAccountResponse(account));
    },

    async update(req, res) {
      const { params, body } = req.valid;
      const member = await membershipService.update({ auth: req.auth, ...params, changes: body });
      res.json(toMemberResponse(member));
    },

    async listRoles(req, res) {
      const member = await membershipService.get({ auth: req.auth, ...req.valid.params });
      res.json(toWholePage(member.roles, toRoleResponse));
    },

    async addRole(req, res) {
      const { params, body } = req.valid;
      const role = await membershipService.addRole({ auth: req.auth, ...params, ...body });
      res.status(201).json(toRoleResponse(role));
    },

    async removeRole(req, res) {
      await membershipService.removeRole({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },

    async remove(req, res) {
      await membershipService.remove({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },
  };
}
