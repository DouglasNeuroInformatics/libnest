export type CryptoOptions = {
  pbkdf2Params?: {
    iterations: number;
  };
  /**
   * A secret mixed into every password hash that {@link CryptoService.hashPassword} writes, kept out of the
   * database. Hashes written without it still verify, and {@link CryptoService.needsRehash} reports them.
   * Changing or losing it invalidates every password hashed with it.
   */
  pepper?: string;
  secretKey: string;
};
