import { describe, expect, expectTypeOf, it } from 'vitest';

import { $BaseEnv } from '../env.schema.js';

import type { BaseEnvSchema } from '../../utils/env.utils.js';

describe('$BaseEnv', () => {
  it('should parse and validate a correct configuration', () => {
    const input = {
      API_PORT: '5500',
      DEBUG: 'true',
      NODE_ENV: 'development',
      SECRET_KEY: 'a2c2ee0ef53a858201ee8a5fc4b5955ccd4bb7c8fee8d00a',
      VERBOSE: 'true'
    };
    const result = $BaseEnv.parse(input);
    expect(result).toEqual({
      ...input,
      API_PORT: 5500,
      DEBUG: true,
      THROTTLER_ENABLED: true,
      VERBOSE: true
    });
  });

  it('should fail if SECRET_KEY is too short', () => {
    const input = {
      MONGO_URI: 'mongodb://localhost:27017',
      NODE_ENV: 'development',
      SECRET_KEY: '25258d38'
    };
    expect(() => $BaseEnv.parse(input)).toThrow();
  });

  describe('HASH_PEPPER', () => {
    const input = {
      API_PORT: '5500',
      NODE_ENV: 'development',
      SECRET_KEY: 'a2c2ee0ef53a858201ee8a5fc4b5955ccd4bb7c8fee8d00a'
    };

    it('should leave HASH_PEPPER undefined when it is not set, so the pepper stays opt-in', () => {
      expect($BaseEnv.parse(input).HASH_PEPPER).toBeUndefined();
    });

    it('should accept a HASH_PEPPER of 32 characters', () => {
      const pepper = 'f3a9c1e7b5d20486a1c3e5f7b9d0e2a4';
      expect($BaseEnv.parse({ ...input, HASH_PEPPER: pepper }).HASH_PEPPER).toBe(pepper);
    });

    it('should fail if HASH_PEPPER is shorter than 32 characters', () => {
      expect(() => $BaseEnv.parse({ ...input, HASH_PEPPER: 'f3a9c1e7b5d20486a1c3e5f7b9d0e2a' })).toThrow();
    });

    it('should keep a schema that does not declare HASH_PEPPER a valid environment schema, so applications need not change', () => {
      expectTypeOf($BaseEnv.omit({ HASH_PEPPER: true })).toExtend<BaseEnvSchema>();
    });
  });
});
