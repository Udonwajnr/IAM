import { toPage } from '../../lib/pagination.js';
import { toOrganizationResponse } from './organization.schemas.js';

export function createOrganizationController({ organizationService }) {
  return {
    async create(req, res) {
      const result = await organizationService.create({ auth: req.auth, ...req.valid.body });
      res
        .status(201)
        .location(`${req.baseUrl}/${result.organization.id}`)
        .json(toOrganizationResponse(result));
    },

    async list(req, res) {
      const { query } = req.valid;
      const memberships = await organizationService.list({ auth: req.auth, ...query });
      res.json(
        toPage(memberships, query.limit, (membership) =>
          toOrganizationResponse({ organization: membership.organization, membership }),
        ),
      );
    },

    async get(req, res) {
      const result = await organizationService.get({ auth: req.auth, ...req.valid.params });
      res.json(toOrganizationResponse(result));
    },

    async update(req, res) {
      const { params, body } = req.valid;
      const result = await organizationService.update({ auth: req.auth, ...params, changes: body });
      res.json(toOrganizationResponse(result));
    },

    async deactivate(req, res) {
      await organizationService.deactivate({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },
  };
}
