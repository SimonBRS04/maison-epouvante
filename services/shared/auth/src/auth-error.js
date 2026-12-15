/** Authentication error carrying the code sent back to the client. */
export class AuthError extends Error {
  /**
   * @param {string} code API error code.
   * @param {string} message Message displayed to the API client.
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Creates the generic error for a rejected token.
 * @returns {AuthError}
 */
export function invalidTokenError() {
  return new AuthError('JETON_INVALIDE', 'Jeton invalide ou expiré.');
}
