import { toPage } from '../../lib/pagination.js';
import { toPermissionResponse, toRoleResponse, toWholePage } from './role.schemas.js';

export function createRoleController({ roleService }) {
  return {
    async list(req, res) {
      const { params, query } = req.valid;
      const roles = await roleService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(roles, query.limit, toRoleResponse));
    },

    async get(req, res) {
      res.json(toRoleResponse(await roleService.get({ auth: req.auth, ...req.valid.params })));
    },

    async create(req, res) {
      const { params, body } = req.valid;
      const role = await roleService.create({ auth: req.auth, ...params, ...body });
      res.status(201).location(`${req.baseUrl}/roles/${role.id}`).json(toRoleResponse(role));
    },

    async update(req, res) {
      const { params, body } = req.valid;
      const role = await roleService.update({ auth: req.auth, ...params, changes: body });
      res.json(toRoleResponse(role));
    },

    async remove(req, res) {
      await roleService.remove({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },

    async listCatalog(req, res) {
      const permissions = await roleService.listCatalog({ auth: req.auth, ...req.valid.params });
      res.json(toWholePage(permissions, toPermissionResponse));
    },

    async listPermissions(req, res) {
      const { params } = req.valid;
      const permissions = await roleService.listPermissions({ auth: req.auth, ...params });
      res.json(toWholePage(permissions, toPermissionResponse));
    },

    async replacePermissions(req, res) {
      const { params, body } = req.valid;
      const permissions = await roleService.replacePermissions({
        auth: req.auth,
        ...params,
        ...body,
      });
      res.json(toWholePage(permissions, toPermissionResponse));
    },
  };
}
