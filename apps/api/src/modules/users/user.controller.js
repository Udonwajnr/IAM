import { toCurrentUserResponse } from './user.schemas.js';

export function createUserController({ userService }) {
  return {
    async getCurrent(req, res) {
      res.json(toCurrentUserResponse(await userService.get({ auth: req.auth })));
    },

    async updateCurrent(req, res) {
      const user = await userService.update({ auth: req.auth, changes: req.valid.body });
      res.json(toCurrentUserResponse(user));
    },
  };
}
