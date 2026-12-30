import { toPage } from '../../lib/pagination.js';
import {
  toEvaluationResponse,
  toPolicyResponse,
  toPolicyVersionResponse,
} from './policy.schemas.js';

export function createPolicyController({ policyService }) {
  const inputOf = (req) => ({ auth: req.auth, ...req.valid.params });

  return {
    async list(req, res) {
      const { query } = req.valid;
      const policies = await policyService.list({ ...inputOf(req), ...query });
      res.json(toPage(policies, query.limit, toPolicyResponse));
    },

    async get(req, res) {
      res.json(toPolicyResponse(await policyService.get(inputOf(req))));
    },

    async create(req, res) {
      const policy = await policyService.create({ ...inputOf(req), fields: req.valid.body });
      res.status(201).location(`${req.baseUrl}/${policy.id}`).json(toPolicyResponse(policy));
    },

    async update(req, res) {
      const { expectedRevision, ...changes } = req.valid.body;
      const policy = await policyService.update({ ...inputOf(req), changes, expectedRevision });
      res.json(toPolicyResponse(policy));
    },

    async remove(req, res) {
      await policyService.remove(inputOf(req));
      res.status(204).end();
    },

    async activate(req, res) {
      res.json(
        toPolicyResponse(await policyService.activate({ ...inputOf(req), ...req.valid.body })),
      );
    },

    async disable(req, res) {
      res.json(toPolicyResponse(await policyService.disable(inputOf(req))));
    },

    async listVersions(req, res) {
      const { query } = req.valid;
      const versions = await policyService.listVersions({ ...inputOf(req), ...query });
      res.json(toPage(versions, query.limit, toPolicyVersionResponse));
    },

    async validate(req, res) {
      const issues = await policyService.validate({ ...inputOf(req), rule: req.valid.body });
      res.json({ isValid: issues.length === 0, issues });
    },

    async evaluate(req, res) {
      const result = await policyService.evaluate({ ...inputOf(req), question: req.valid.body });
      res.json(toEvaluationResponse(result));
    },
  };
}
