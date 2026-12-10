import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BinaryLike } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { CryptoOptions } from './crypto.config.js';

/**
 * The label from which the password key is derived, as `HMAC-SHA256(pepper, PASSWORD_KEY_LABEL)`, so that
 * any other use of the same pepper derives a different key. Every peppered hash depends on it: it can never
 * change.
 */
const PASSWORD_KEY_LABEL = 'password';

/** Prefixes a hash derived through the password key: `v2$<hash>$<salt>`, where an unpeppered one is `<hash>$<salt>`. */
const PEPPERED_HASH_TAG = 'v2';

const PBKDF2_KEY_LENGTH = 64;

const SALT_LENGTH = 16;

type PasswordHashFormat = 'peppered' | 'unpeppered';

type StoredPasswordHash = {
  format: PasswordHashFormat;
  hash: Buffer;
  salt: string;
};

function isHex(value: string | undefined, byteLength: number): value is string {
  return value?.length === byteLength * 2 && /^[0-9a-f]*$/.test(value);
}

/** Returns `null` for anything but a hash in a format that {@link CryptoService.hashPassword} writes. */
function parseStoredPasswordHash(hashedPassword: string): null | StoredPasswordHash {
  const parts = hashedPassword.split('$');
  const format: PasswordHashFormat = parts[0] === PEPPERED_HASH_TAG ? 'peppered' : 'unpeppered';
  const [hash, salt, ...extraParts] = format === 'peppered' ? parts.slice(1) : parts;
  if (extraParts.length > 0 || !isHex(hash, PBKDF2_KEY_LENGTH) || !isHex(salt, SALT_LENGTH)) {
    return null;
  }
  return { format, hash: Buffer.from(hash, 'hex'), salt };
}

function formatStoredPasswordHash({ format, hash, salt }: StoredPasswordHash): string {
  const parts = [hash.toString('hex'), salt];
  return (format === 'peppered' ? [PEPPERED_HASH_TAG, ...parts] : parts).join('$');
}

@Injectable()
export class CryptoService {
  private readonly passwordKey: Buffer | null;
  private readonly pbkdf2Params: NonNullable<CryptoOptions['pbkdf2Params']>;
  private readonly secretKey: string;

  constructor(options: CryptoOptions) {
    this.passwordKey =
      options.pepper === undefined ? null : createHmac('sha256', options.pepper).update(PASSWORD_KEY_LABEL).digest();
    this.pbkdf2Params = options.pbkdf2Params ?? {
      iterations: 100_000
    };
    this.secretKey = options.secretKey;
  }

  /**
   * Verifies a password against a hash from {@link CryptoService.hashPassword}, peppered or not. A malformed
   * hash verifies nothing. A hash written under a different pepper cannot be told from a wrong password, so it
   * fails verification too.
   * @throws Error if the hash is peppered and no pepper is configured
   */
  async comparePassword(password: string, hashedPassword: string): Promise<boolean> {
    const storedHash = parseStoredPasswordHash(hashedPassword);
    if (!storedHash) {
      return false;
    }
    const hash = await this.derivePasswordHash(password, storedHash.salt, storedHash.format);
    // Both are PBKDF2_KEY_LENGTH bytes, the parser admitting no other length, so timingSafeEqual cannot throw.
    return timingSafeEqual(hash, storedHash.hash);
  }

  hash(source: string): string {
    return createHash('sha256')
      .update(source + this.secretKey)
      .digest('hex');
  }

  async hashPassword(password: string): Promise<string> {
    const format: PasswordHashFormat = this.passwordKey ? 'peppered' : 'unpeppered';
    const salt = this.genSalt();
    const hash = await this.derivePasswordHash(password, salt, format);
    return formatStoredPasswordHash({ format, hash, salt });
  }

  /**
   * Whether a hash, once its password is verified, should be replaced with a fresh one from
   * {@link CryptoService.hashPassword}: true when a pepper is configured and the hash was written without one.
   */
  needsRehash(hashedPassword: string): boolean {
    return this.passwordKey !== null && parseStoredPasswordHash(hashedPassword)?.format === 'unpeppered';
  }

  private derivePasswordHash(password: string, salt: string, format: PasswordHashFormat): Promise<Buffer> {
    if (format === 'unpeppered') {
      return this.pbkdf2(password, salt);
    }
    if (!this.passwordKey) {
      throw new Error(
        'Cannot verify a peppered password hash: no pepper is configured. Set HASH_PEPPER (CryptoOptions.pepper) to the pepper it was hashed with.'
      );
    }
    return this.pbkdf2(createHmac('sha256', this.passwordKey).update(password).digest(), salt);
  }

  private genSalt(): string {
    return randomBytes(SALT_LENGTH).toString('hex');
  }

  private pbkdf2(password: BinaryLike, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      pbkdf2(password, salt, this.pbkdf2Params.iterations, PBKDF2_KEY_LENGTH, 'sha512', (err, key) => {
        if (err) {
          return reject(err);
        }
        resolve(key);
      });
    });
  }
}
