import { once } from 'node:events';
import express from 'express';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuth } from '../src/index.js';

const ISSUER = 'https://issuer.example/';
const AUDIENCE = 'poc';
const KEY_ID = 'test-key';
const MEMBER_ROUTE = '/member';
const MODERATOR_ROUTE = '/moderator';
const TIMING_HEADER = /^auth;dur=\d+(\.\d+)?$/;

function buildApp(auth) {
  const app = express();
  app.get('/identity', auth.requireAuth(), (req, res) => res.json(req.user));
  app.get(MEMBER_ROUTE, auth.requireRole('member'), (req, res) => res.json(req.user));
  app.get(MODERATOR_ROUTE, auth.requireRole('moderator'), (req, res) => res.json(req.user));
  return app;
}

describe('createAuth', () => {
  it('rejects an unknown provider', () => {
    expect(() => createAuth({ provider: 'ldap' })).toThrow(/Unknown SSO/);
  });

  it('refuses the none mode in production', () => {
    expect(() => createAuth({ provider: 'none', nodeEnv: 'production' })).toThrow(/forbidden/);
  });

  it.each(['issuer', 'audience', 'jwksUri'])(
    'rejects a missing JWT setting at startup: %s',
    (setting) => {
      const options = { issuer: ISSUER, audience: AUDIENCE, jwksUri: `${ISSUER}jwks` };
      expect(() => createAuth({ ...options, provider: 'keycloak', [setting]: '' })).toThrow(
        /requires SSO_ISSUER, SSO_AUDIENCE and SSO_JWKS_URI/,
      );
    },
  );
});

describe('none mode', () => {
  const app = buildApp(createAuth({ provider: 'none', nodeEnv: 'test' }));

  it('provides a development user with every role', async () => {
    const res = await request(app).get(MODERATOR_ROUTE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'dev-membre',
      roles: ['member', 'moderator'],
      provider: 'none',
    });
  });

  it.each(['member', 'membre'])('reads development headers with the role %s', async (role) => {
    const res = await request(app)
      .get(MEMBER_ROUTE)
      .set('X-Dev-User', 'm-042')
      .set('X-Dev-Roles', role);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: 'm-042', roles: ['member'], provider: 'none' });
  });

  it('returns 403 when the role is missing', async () => {
    const res = await request(app).get(MODERATOR_ROUTE).set('X-Dev-Roles', 'member');
    expect(res.status).toBe(403);
    expect(res.body.erreur.code).toBe('ROLE_MANQUANT');
  });

  it('adds the Server-Timing header', async () => {
    const res = await request(app).get(MEMBER_ROUTE);
    expect(res.headers['server-timing']).toMatch(TIMING_HEADER);
  });
});

describe('JWT modes', () => {
  let privateKey;
  let jwksServer;
  let jwksUri;
  let jwksRequests = 0;

  beforeAll(async () => {
    const keyPair = await generateKeyPair('RS256');
    privateKey = keyPair.privateKey;
    const publicJwk = { ...(await exportJWK(keyPair.publicKey)), kid: KEY_ID };
    const jwksApp = express();
    jwksApp.get('/jwks', (_req, res) => {
      jwksRequests += 1;
      res.json({ keys: [publicJwk] });
    });
    jwksServer = jwksApp.listen(0, '127.0.0.1');
    await once(jwksServer, 'listening');
    jwksUri = `http://127.0.0.1:${jwksServer.address().port}/jwks`;
  });

  afterAll(async () => {
    if (jwksServer?.listening) {
      await new Promise((resolve, reject) => {
        jwksServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  function signToken(claims = {}) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: ISSUER, aud: AUDIENCE, sub: 'm-042', exp: now + 300, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
      .sign(privateKey);
  }

  const roles = ['member', 'moderator'];
  const keycloakRoles = { realm_access: { roles } };
  const auth0Roles = { 'https://maison-epouvante.fr/roles': roles };

  describe.each([
    { provider: 'keycloak', roleClaims: keycloakRoles, otherRoleClaims: auth0Roles },
    { provider: 'auth0', roleClaims: auth0Roles, otherRoleClaims: keycloakRoles },
  ])('$provider mode', ({ provider, roleClaims, otherRoleClaims }) => {
    let app;

    beforeEach(() => {
      app = buildApp(createAuth({ provider, issuer: ISSUER, audience: AUDIENCE, jwksUri }));
    });

    it('sets the verified user and reuses the JWKS across requests', async () => {
      const requestsBefore = jwksRequests;
      const token = await signToken(roleClaims);
      const res = await request(app).get(MODERATOR_ROUTE).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: 'm-042', roles, provider });
      expect(res.headers['server-timing']).toMatch(TIMING_HEADER);

      await request(app).get(MEMBER_ROUTE).set('Authorization', `Bearer ${token}`).expect(200);
      expect(jwksRequests - requestsBefore).toBe(1);
    });

    it('returns 401 for a missing token, even with development headers', async () => {
      const res = await request(app).get(MODERATOR_ROUTE).set('X-Dev-Roles', 'moderator');
      expect(res.status).toBe(401);
      expect(res.body.erreur.code).toBe('NON_AUTHENTIFIE');
      expect(res.headers['server-timing']).toMatch(TIMING_HEADER);
    });

    it('returns 403 for a valid identity without provider roles', async () => {
      const token = await signToken(otherRoleClaims);
      const authorization = `Bearer ${token}`;
      await request(app)
        .get('/identity')
        .set('Authorization', authorization)
        .expect(200, { id: 'm-042', roles: [], provider });

      const res = await request(app).get(MODERATOR_ROUTE).set('Authorization', authorization);
      expect(res.status).toBe(403);
      expect(res.body.erreur.code).toBe('ROLE_MANQUANT');
      expect(res.headers['server-timing']).toMatch(TIMING_HEADER);
    });

    it.each([
      ['an expired token', { exp: 1 }],
      ['a token with the wrong audience', { aud: 'other-api' }],
      ['a token with the wrong issuer', { iss: 'https://other.example/' }],
      ['a token without an expiry', { exp: undefined }],
      ['a token without a subject', { sub: undefined }],
    ])('returns 401 for %s', async (_title, claims) => {
      const token = await signToken({ ...roleClaims, ...claims });
      const res = await request(app).get(MODERATOR_ROUTE).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
      expect(res.body.erreur.code).toBe('JETON_INVALIDE');
      expect(res.headers['server-timing']).toMatch(TIMING_HEADER);
    });

    it('returns 401 for a malformed token', async () => {
      const res = await request(app).get(MODERATOR_ROUTE).set('Authorization', 'Bearer invalid');
      expect(res.status).toBe(401);
      expect(res.body.erreur.code).toBe('JETON_INVALIDE');
    });

    it('returns 401 when the signature has been altered', async () => {
      const [header, payload, signature] = (await signToken(roleClaims)).split('.');
      const firstCharacter = signature.startsWith('A') ? 'B' : 'A';
      const token = `${header}.${payload}.${firstCharacter}${signature.slice(1)}`;
      const res = await request(app).get(MODERATOR_ROUTE).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
      expect(res.body.erreur.code).toBe('JETON_INVALIDE');
    });
  });
});
