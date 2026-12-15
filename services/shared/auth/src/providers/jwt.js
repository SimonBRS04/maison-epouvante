import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AuthError, invalidTokenError } from '../auth-error.js';

const AUTH0_ROLES_CLAIM = 'https://maison-epouvante.fr/roles';

/**
 * Creates a verifier that shares one JWKS cache across requests.
 * @param {'keycloak'|'auth0'} provider
 * @param {{ issuer: string, audience: string, jwksUri: string }} options
 * @returns {{ verify: Function }}
 */
export function createJwtVerifier(provider, { issuer, audience, jwksUri }) {
  if ([issuer, audience, jwksUri].some((value) => typeof value !== 'string' || !value.trim())) {
    throw new Error(`SSO=${provider} requires SSO_ISSUER, SSO_AUDIENCE and SSO_JWKS_URI.`);
  }

  const url = new URL(jwksUri);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('SSO_JWKS_URI must be an HTTP(S) URL.');
  }

  const jwks = createRemoteJWKSet(url);
  const options = { issuer, audience, requiredClaims: ['sub', 'exp'], clockTolerance: 5 };

  return {
    async verify(req) {
      const authorization = req.get('Authorization');
      if (!authorization) {
        throw new AuthError('NON_AUTHENTIFIE', 'Jeton d’accès manquant.');
      }

      const token = /^Bearer +(\S+)$/i.exec(authorization)?.[1];
      if (!token) throw invalidTokenError();

      const { payload } = await jwtVerify(token, jwks, options).catch(() => {
        throw invalidTokenError();
      });
      if (typeof payload.sub !== 'string' || !payload.sub.trim()) throw invalidTokenError();

      return { id: payload.sub, roles: extractRoles(payload, provider), provider };
    },
  };
}

function extractRoles(payload, provider) {
  const roles = provider === 'keycloak' ? payload.realm_access?.roles : payload[AUTH0_ROLES_CLAIM];
  return Array.isArray(roles) ? roles.filter((role) => typeof role === 'string') : [];
}
