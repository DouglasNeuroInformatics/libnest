import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import type { CryptoOptions } from './crypto.config.js';

const PBKDF2_KEY_LENGTH = 64;

const SALT_LENGTH = 16;

type StoredPasswordHash = {
  hash: Buffer;
  salt: string;
};

function isHex(value: string | undefined, byteLength: number): value is string {
  return value?.length === byteLength * 2 && /^[0-9a-f]*$/.test(value);
}

/** Returns `null` for anything but a hash in the format that {@link CryptoService.hashPassword} writes. */
function parseStoredPasswordHash(hashedPassword: string): null | StoredPasswordHash {
  const [hash, salt, ...extraParts] = hashedPassword.split('$');
  if (extraParts.length > 0 || !isHex(hash, PBKDF2_KEY_LENGTH) || !isHex(salt, SALT_LENGTH)) {
    return null;
  }
  return { hash: Buffer.from(hash, 'hex'), salt };
}

@Injectable()
export class CryptoService {
  private readonly pbkdf2Params: NonNullable<CryptoOptions['pbkdf2Params']>;
  private readonly secretKey: string;

  constructor(options: CryptoOptions) {
    this.pbkdf2Params = options.pbkdf2Params ?? {
      iterations: 100_000
    };
    this.secretKey = options.secretKey;
  }

  /** Verifies a password against a hash from {@link CryptoService.hashPassword}. A malformed hash verifies nothing. */
  async comparePassword(password: string, hashedPassword: string): Promise<boolean> {
    const storedHash = parseStoredPasswordHash(hashedPassword);
    if (!storedHash) {
      return false;
    }
    const hash = await this.pbkdf2(password, storedHash.salt);
    // Both are PBKDF2_KEY_LENGTH bytes, the parser admitting no other length, so timingSafeEqual cannot throw.
    return timingSafeEqual(hash, storedHash.hash);
  }

  hash(source: string): string {
    return createHash('sha256')
      .update(source + this.secretKey)
      .digest('hex');
  }

  async hashPassword(password: string): Promise<string> {
    const salt = this.genSalt();
    const hash = await this.pbkdf2(password, salt);
    return [hash.toString('hex'), salt].join('$');
  }

  private genSalt(): string {
    return randomBytes(SALT_LENGTH).toString('hex');
  }

  private pbkdf2(password: string, salt: string): Promise<Buffer> {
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
