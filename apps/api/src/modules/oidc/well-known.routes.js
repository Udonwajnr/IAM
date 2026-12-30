import cors from 'cors';
import { Router } from 'express';

/**
 * What clients and APIs need to know about this server. Public, the same for
 * everyone, and readable by any website.
 */
export function createWellKnownRouter({ metadata, publicKeys }) {
  const router = Router();
  router.use(cors({ origin: '*', methods: ['GET'], maxAge: 600 }));
  router.get('/openid-configuration', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=3600').json(metadata);
  });
  router.get('/jwks.json', (_req, res) => {
    sendPublicKeys(res, publicKeys);
  });
  return router;
}

/** Cached briefly, so that a new key is known before it is used. See the documentation. */
export const sendPublicKeys = (res, publicKeys) =>
  res.set('Cache-Control', 'public, max-age=300').json(publicKeys);
