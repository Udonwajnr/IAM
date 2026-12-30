import { toPage } from '../../lib/pagination.js';
import { toPermissionResponse, toWholePage } from '../roles/role.schemas.js';
import { toApplicationRoleResponse } from './application-role.schemas.js';

/** The caller, the application from the path, and the other IDs in the path. */
function readRequest(req) {
  const { organizationId, applicationId, ...ids } = req.valid.params;
  return { auth: req.auth, context: { organizationId, applicationId }, ...ids };
}

export function createApplicationRoleController({ applicationRoleService, endUserRoleService }) {
  return {
    async list(req, res) {
      const { query } = req.valid;
      const roles = await applicationRoleService.list({ ...readRequest(req), ...query });
      res.json(toPage(roles, query.limit, toApplicationRoleResponse));
    },

    async get(req, res) {
      res.json(toApplicationRoleResponse(await applicationRoleService.get(readRequest(req))));
    },

    async create(req, res) {
      const role = await applicationRoleService.create({ ...readRequest(req), ...req.valid.body });
      res
        .status(201)
        .location(`${req.baseUrl}/roles/${role.id}`)
        .json(toApplicationRoleResponse(role));
    },

    async update(req, res) {
      const changes = req.valid.body;
      const role = await applicationRoleService.update({ ...readRequest(req), changes });
      res.json(toApplicationRoleResponse(role));
    },

    async replacePermissions(req, res) {
      const permissions = await applicationRoleService.replacePermissions({
        ...readRequest(req),
        ...req.valid.body,
      });
      res.json(toWholePage(permissions, toPermissionResponse));
    },

    async remove(req, res) {
      await applicationRoleService.remove(readRequest(req));
      res.status(204).end();
    },

    async listPermissions(req, res) {
      const { query } = req.valid;
      const permissions = await applicationRoleService.listPermissions({
        ...readRequest(req),
        ...query,
      });
      res.json(toPage(permissions, query.limit, toPermissionResponse));
    },

    async createPermission(req, res) {
      const permission = await applicationRoleService.createPermission({
        ...readRequest(req),
        ...req.valid.body,
      });
      res.status(201).json(toPermissionResponse(permission));
    },

    async updatePermission(req, res) {
      const changes = req.valid.body;
      const permission = await applicationRoleService.updatePermission({
        ...readRequest(req),
        changes,
      });
      res.json(toPermissionResponse(permission));
    },

    async removePermission(req, res) {
      await applicationRoleService.removePermission(readRequest(req));
      res.status(204).end();
    },

    async listForEndUser(req, res) {
      const roles = await endUserRoleService.list(readRequest(req));
      res.json(toWholePage(roles, toApplicationRoleResponse));
    },

    async assign(req, res) {
      const role = await endUserRoleService.assign({ ...readRequest(req), ...req.valid.body });
      res.status(201).json(toApplicationRoleResponse(role));
    },

    async unassign(req, res) {
      await endUserRoleService.unassign(readRequest(req));
      res.status(204).end();
    },
  };
}
