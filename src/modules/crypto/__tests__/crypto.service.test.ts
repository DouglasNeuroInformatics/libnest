import * as crypto from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CryptoService } from '../crypto.service.js';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>())
}));

const PEPPER = '6a1f0c3e9b5d47a28c0e4f7b1d3a5c9e';

const OTHER_PEPPER = 'e9c5a3d1b7f4e0c82a74d5b9e3c0f1a6';

const SALT = '0123456789abcdef0123456789abcdef';

/** PBKDF2 as `hashPassword` runs it with one iteration, computed independently so the stored formats are pinned. */
const pbkdf2Hex = (password: crypto.BinaryLike, salt: string): string => {
  return crypto.pbkdf2Sync(password, salt, 1, 64, 'sha512').toString('hex');
};

const UNPEPPERED_HASH = `${pbkdf2Hex('foo', SALT)}$${SALT}`;

const createCryptoService = (pepper?: string): CryptoService => {
  return new CryptoService({ pbkdf2Params: { iterations: 1 }, pepper, secretKey: 'testing' });
};

describe('CryptoService', () => {
  let cryptoService: CryptoService;

  beforeEach(() => {
    cryptoService = new CryptoService({
      secretKey: 'testing'
    });
  });

  describe('hash', () => {
    it('should create a hash that is not equal to the input value', () => {
      expect(cryptoService.hash('foo')).not.toBe('foo');
    });

    it('should create two hashes with the same value', () => {
      expect(cryptoService.hash('foo')).toBe(cryptoService.hash('foo'));
    });
  });

  describe('hashPassword', () => {
    it('should create a hash that is not equal to the input value', async () => {
      await expect(cryptoService.hashPassword('foo')).resolves.not.toBe('foo');
    });

    it('should create two different hashes for the same value, both of which can be verified', async () => {
      const h1 = await cryptoService.hashPassword('foo');
      const h2 = await cryptoService.hashPassword('foo');
      expect(h1).not.toBe(h2);
      await expect(cryptoService.comparePassword('foo', h1)).resolves.toBe(true);
      await expect(cryptoService.comparePassword('foo', h2)).resolves.toBe(true);
    });

    it('should return false when comparing a hash with an incorrect value', async () => {
      const hash = await cryptoService.hashPassword('foo');
      await expect(cryptoService.comparePassword('bar', hash)).resolves.toBe(false);
    });

    it('should throw if pbkdf2 rejects', async () => {
      vi.spyOn(crypto, 'pbkdf2').mockImplementationOnce((_password, _salt, _iterations, _keylen, _digest, callback) => {
        setTimeout(() => {
          callback(new Error('ERROR!'), null!);
        }, 100);
      });
      await expect(cryptoService.hashPassword('foo')).rejects.toThrow('ERROR!');
    });

    it('should write the untagged hash$salt of earlier releases without a pepper, so they can still read it', async () => {
      const hashedPassword = await createCryptoService().hashPassword('foo');
      const salt = hashedPassword.slice(-32);
      expect(hashedPassword).toBe(`${pbkdf2Hex('foo', salt)}$${salt}`);
    });

    it('should write v2$hash$salt over HMAC-SHA256(HMAC-SHA256(pepper, "password"), password) with a pepper, so later releases can verify it', async () => {
      const hashedPassword = await createCryptoService(PEPPER).hashPassword('foo');
      const salt = hashedPassword.slice(-32);
      const passwordKey = crypto.createHmac('sha256', PEPPER).update('password').digest();
      const pepperedPassword = crypto.createHmac('sha256', passwordKey).update('foo').digest();
      expect(hashedPassword).toBe(`v2$${pbkdf2Hex(pepperedPassword, salt)}$${salt}`);
    });
  });

  describe('comparePassword', () => {
    it('should verify a hash written without a pepper once a pepper is set, so existing passwords keep working', async () => {
      await expect(createCryptoService(PEPPER).comparePassword('foo', UNPEPPERED_HASH)).resolves.toBe(true);
    });

    it('should verify a peppered hash under the same pepper', async () => {
      const cryptoService = createCryptoService(PEPPER);
      const hashedPassword = await cryptoService.hashPassword('foo');
      await expect(cryptoService.comparePassword('foo', hashedPassword)).resolves.toBe(true);
    });

    it('should reject a wrong password against a peppered hash', async () => {
      const cryptoService = createCryptoService(PEPPER);
      const hashedPassword = await cryptoService.hashPassword('foo');
      await expect(cryptoService.comparePassword('bar', hashedPassword)).resolves.toBe(false);
    });

    it('should reject a peppered hash under a different pepper, which cannot be told from a wrong password', async () => {
      const hashedPassword = await createCryptoService(PEPPER).hashPassword('foo');
      await expect(createCryptoService(OTHER_PEPPER).comparePassword('foo', hashedPassword)).resolves.toBe(false);
    });

    it('should throw on a peppered hash when no pepper is set, since that is a misconfiguration and not a wrong password', async () => {
      const hashedPassword = await createCryptoService(PEPPER).hashPassword('foo');
      await expect(createCryptoService().comparePassword('foo', hashedPassword)).rejects.toThrow(
        'no pepper is configured'
      );
    });

    it.each([
      ['an empty string', ''],
      ['a hash without its salt', pbkdf2Hex('foo', SALT)],
      ['an empty salt', `${pbkdf2Hex('foo', SALT)}$`],
      ['an extra part', `${pbkdf2Hex('foo', SALT)}$${SALT}$${SALT}`],
      ['an unknown tag', `v3$${UNPEPPERED_HASH}`],
      ['a tag alone', 'v2'],
      ['a tagged hash without its salt', `v2$${pbkdf2Hex('foo', SALT)}`],
      ['a non-hex hash', `${pbkdf2Hex('foo', SALT).slice(1)}g$${SALT}`],
      ['a non-hex salt', `${pbkdf2Hex('foo', SALT)}$${SALT.slice(1)}g`],
      ['a short hash', `${pbkdf2Hex('foo', SALT).slice(2)}$${SALT}`],
      ['a short salt', `${pbkdf2Hex('foo', SALT.slice(2))}$${SALT.slice(2)}`]
    ])('should return false rather than throw for %s, even with the right password', async (_, hashedPassword) => {
      await expect(createCryptoService().comparePassword('foo', hashedPassword)).resolves.toBe(false);
    });
  });

  describe('needsRehash', () => {
    it('should report a hash written without a pepper once a pepper is set, so the caller can replace it', () => {
      expect(createCryptoService(PEPPER).needsRehash(UNPEPPERED_HASH)).toBe(true);
    });

    it('should not report a peppered hash', async () => {
      const cryptoService = createCryptoService(PEPPER);
      expect(cryptoService.needsRehash(await cryptoService.hashPassword('foo'))).toBe(false);
    });

    it('should not report a malformed hash', () => {
      expect(createCryptoService(PEPPER).needsRehash(`v3$${UNPEPPERED_HASH}`)).toBe(false);
    });

    it('should not report any hash when no pepper is set', () => {
      expect(createCryptoService().needsRehash(UNPEPPERED_HASH)).toBe(false);
    });
  });
});
