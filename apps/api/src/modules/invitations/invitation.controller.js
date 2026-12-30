import { toPage } from '../../lib/pagination.js';
import { toOrganizationResponse } from '../organizations/organization.schemas.js';
import { toInvitationResponse, toSentInvitationResponse } from './invitation.schemas.js';

export function createInvitationController({ invitationService }) {
  return {
    async create(req, res) {
      const { params, body } = req.valid;
      const result = await invitationService.create({ auth: req.auth, ...params, ...body });
      res.status(201).json(toSentInvitationResponse(result));
    },

    async list(req, res) {
      const { params, query } = req.valid;
      const invitations = await invitationService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(invitations, query.limit, toInvitationResponse));
    },

    async accept(req, res) {
      const result = await invitationService.accept({ auth: req.auth, ...req.valid.params });
      res.json(toOrganizationResponse(result));
    },

    async revoke(req, res) {
      const invitation = await invitationService.revoke({ auth: req.auth, ...req.valid.params });
      res.json(toInvitationResponse(invitation));
    },

    async resend(req, res) {
      const result = await invitationService.resend({ auth: req.auth, ...req.valid.params });
      res.json(toSentInvitationResponse(result));
    },
  };
}
