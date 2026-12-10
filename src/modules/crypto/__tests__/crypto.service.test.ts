import * as crypto from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CryptoService } from '../crypto.service.js';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>())
}));

const SALT = '0123456789abcdef0123456789abcdef';

/** PBKDF2 as `hashPassword` runs it with one iteration, computed independently so the stored formats are pinned. */
const pbkdf2Hex = (password: crypto.BinaryLike, salt: string): string => {
  return crypto.pbkdf2Sync(password, salt, 1, 64, 'sha512').toString('hex');
};

const createCryptoService = (): CryptoService => {
  return new CryptoService({ pbkdf2Params: { iterations: 1 }, secretKey: 'testing' });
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

    it('should write the untagged hash$salt of earlier releases, so they can still read it', async () => {
      const hashedPassword = await createCryptoService().hashPassword('foo');
      const salt = hashedPassword.slice(-32);
      expect(hashedPassword).toBe(`${pbkdf2Hex('foo', salt)}$${salt}`);
    });
  });

  describe('comparePassword', () => {
    it.each([
      ['an empty string', ''],
      ['a hash without its salt', pbkdf2Hex('foo', SALT)],
      ['an empty salt', `${pbkdf2Hex('foo', SALT)}$`],
      ['an extra part', `${pbkdf2Hex('foo', SALT)}$${SALT}$${SALT}`],
      ['a non-hex hash', `${pbkdf2Hex('foo', SALT).slice(1)}g$${SALT}`],
      ['a non-hex salt', `${pbkdf2Hex('foo', SALT)}$${SALT.slice(1)}g`],
      ['a short hash', `${pbkdf2Hex('foo', SALT).slice(2)}$${SALT}`],
      ['a short salt', `${pbkdf2Hex('foo', SALT.slice(2))}$${SALT.slice(2)}`]
    ])('should return false rather than throw for %s, even with the right password', async (_, hashedPassword) => {
      await expect(createCryptoService().comparePassword('foo', hashedPassword)).resolves.toBe(false);
    });
  });
});
