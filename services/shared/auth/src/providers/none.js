/**
 * `none` mode: no verification, for development and tests only.
 * Optional headers:
 *   X-Dev-User  : member id (default "dev-membre")
 *   X-Dev-Roles : comma-separated roles (default "member,moderator")
 */
const DEFAULT_ROLES = ['member', 'moderator'];
const ROLE_ALIASES = new Map([
  ['membre', 'member'],
  ['moderateur', 'moderator'],
]);

/**
 * Maps existing route and header values to their development role names.
 * @param {string} role
 * @returns {string}
 */
export function normalizeDevelopmentRole(role) {
  return ROLE_ALIASES.get(role) ?? role;
}

/**
 * Creates a verifier using the development identity headers.
 * @returns {{ verify: Function }}
 */
export function createNoneVerifier() {
  return {
    async verify(req) {
      const rolesHeader = req.get('X-Dev-Roles');
      const roles = rolesHeader
        ? rolesHeader
            .split(',')
            .map((role) => normalizeDevelopmentRole(role.trim()))
            .filter(Boolean)
        : DEFAULT_ROLES;
      return { id: req.get('X-Dev-User') ?? 'dev-membre', roles, provider: 'none' };
    },
  };
}
