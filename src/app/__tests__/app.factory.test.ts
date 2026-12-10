import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { GlobalExceptionFilter } from '../../filters/global-exception.filter.js';
import { delay } from '../../middleware/delay.middleware.js';
import { ConfigService } from '../../modules/config/config.service.js';
import { CryptoService } from '../../modules/crypto/crypto.service.js';
import { ValidationPipe } from '../../pipes/validation.pipe.js';
import { $BaseEnv } from '../../schemas/env.schema.js';
import { AppFactory } from '../app.factory.js';

import type { CryptoOptions } from '../../modules/crypto/crypto.config.js';
import type { BaseEnv } from '../../schemas/env.schema.js';
import type { CreateAppOptions } from '../app.factory.js';

vi.mock(import('../../middleware/delay.middleware.js'), async (importOriginal) => {
  const { delay } = await importOriginal();
  return {
    delay: vi.fn(delay)
  };
});

vi.mock('../../modules/crypto/crypto.service.js', () => {
  return {
    CryptoService: vi.fn(function (this: CryptoService, options: CryptoOptions) {
      Object.assign(this, options);
    })
  };
});

const defaultEnv = {
  API_PORT: '5500',
  DEBUG: 'false',
  NODE_ENV: 'test',
  SECRET_KEY: '2622d72669dd194b98cffd9098b0d04b',
  THROTTLER_ENABLED: 'false',
  VERBOSE: 'false'
} satisfies { [K in keyof BaseEnv]?: string };

const defaultAppOptions: CreateAppOptions = {
  envSchema: $BaseEnv,
  version: '1'
};

// Helper functions
const setupEnv = (env: typeof defaultEnv) => {
  Object.entries(env).forEach(([key, value]) => {
    vi.stubEnv(key, value);
  });
};

const createAppContainer = (options: Partial<CreateAppOptions> = {}) => {
  return AppFactory.create({
    ...defaultAppOptions,
    ...options
  });
};

const createModuleRef = async (options: Partial<CreateAppOptions> = {}) => {
  const appContainer = createAppContainer(options);
  return Test.createTestingModule({
    imports: [appContainer.module]
  }).compile();
};

// Test suites
describe('AppFactory', () => {
  describe('create', () => {
    beforeAll(() => {
      setupEnv(defaultEnv);
    });

    describe('basic configuration', () => {
      it('should create an app with minimal options', () => {
        const appContainer = createAppContainer();

        expect(appContainer).toBeDefined();
        expect(appContainer.module).toBeDefined();
        expect(appContainer.module.imports).toContainEqual(expect.objectContaining({ module: expect.any(Function) }));
        expect(appContainer.module.providers).toContainEqual(
          expect.objectContaining({
            provide: APP_FILTER,
            useClass: GlobalExceptionFilter
          })
        );
        expect(appContainer.module.providers).toContainEqual(
          expect.objectContaining({
            provide: APP_PIPE,
            useClass: ValidationPipe
          })
        );
      });

      it('should create an app with custom providers', () => {
        const customProvider = {
          provide: 'CUSTOM_TOKEN',
          useValue: 'custom value'
        };

        const appContainer = createAppContainer({ providers: [customProvider] });
        expect(appContainer.module.providers).toContainEqual(customProvider);
      });

      it('should create an app with docs configuration', () => {
        const docsConfig = {
          description: 'Test Description',
          path: '/docs' as const,
          title: 'Test API'
        };

        const appContainer = createAppContainer({ docs: docsConfig });
        expect(appContainer.docs).toEqual(docsConfig);
      });
    });

    describe('conditional features', () => {
      it('should create an app with conditional imports', () => {
        class TestModule {}
        const conditionalModule = {
          module: TestModule,
          when: 'DEBUG' as const
        };

        const appContainer = createAppContainer({ imports: [conditionalModule] });
        expect(appContainer.module.imports).not.toContainEqual(expect.objectContaining({ module: TestModule }));
      });

      it('should create an app with throttler enabled', () => {
        vi.stubEnv('THROTTLER_ENABLED', 'true');

        const appContainer = createAppContainer();

        expect(appContainer.module.imports).toContainEqual(
          expect.objectContaining({
            module: ThrottlerModule
          })
        );
        expect(appContainer.module.providers).toContainEqual(
          expect.objectContaining({
            provide: APP_GUARD,
            useClass: ThrottlerGuard
          })
        );

        vi.stubEnv('THROTTLER_ENABLED', defaultEnv.THROTTLER_ENABLED);
      });
    });

    describe('error handling', () => {
      it('should throw an error if it cannot parse the schema', () => {
        vi.stubEnv('VERBOSE', '1');
        expect(() => createAppContainer()).toThrow(
          expect.objectContaining({
            // cause: {
            // details: {
            //   issues: [expect.any(Object)]
            // }
            // },
            details: {
              issues: [
                expect.objectContaining({
                  code: 'invalid_type',
                  expected: 'boolean',
                  path: ['VERBOSE']
                })
              ]
            },
            message: 'Failed to parse environment config'
          })
        );
        vi.stubEnv('VERBOSE', defaultEnv.VERBOSE);
      });
    });

    describe('service configuration', () => {
      describe('default configuration', () => {
        let moduleRef: TestingModule;

        beforeAll(async () => {
          moduleRef = await createModuleRef();
        });

        it('should provide the ConfigService', () => {
          expect(moduleRef.get(ConfigService)).toBeDefined();
        });

        it('should provide the CryptoService with the default number of pbkdf2 iterations', () => {
          expect(moduleRef.get(CryptoService)).toMatchObject({
            pbkdf2Params: {
              iterations: 100_000
            }
          });
        });

        it('should provide the CryptoService with no pepper when HASH_PEPPER is not set', () => {
          expect(moduleRef.get(CryptoService)).toHaveProperty('pepper', undefined);
        });

        it('should not call the delay middleware by default', () => {
          expect(delay).not.toHaveBeenCalled();
        });
      });

      describe('default configuration with delay', () => {
        let moduleRef: TestingModule;

        beforeAll(async () => {
          vi.stubEnv('API_RESPONSE_DELAY', '10');
          moduleRef = await createModuleRef();
        });

        it('should call the delay middleware', async () => {
          const app = moduleRef.createNestApplication(new FastifyAdapter());
          await app.init();
          expect(delay).toHaveBeenCalled();
          await app.close();
        });
      });

      describe('custom configuration', () => {
        let configureMiddleware: Mock;
        let moduleRef: TestingModule;

        beforeAll(async () => {
          vi.stubEnv('API_RESPONSE_DELAY', '10');
          vi.stubEnv('DANGEROUSLY_DISABLE_PBKDF2_ITERATION', 'true');
          vi.stubEnv('HASH_PEPPER', '9d2b7f4a1c6e8035b2d4f6a8c0e1b3d5');
          vi.stubEnv('NODE_ENV', 'development');
          configureMiddleware = vi.fn();
          moduleRef = await createModuleRef({ configureMiddleware });
        });

        it('should provide the CryptoService with pbkdf2 iterations disabled', () => {
          expect(moduleRef.get(CryptoService)).toMatchObject({
            pbkdf2Params: {
              iterations: 1
            }
          });
        });

        it('should provide the CryptoService with the pepper from HASH_PEPPER', () => {
          expect(moduleRef.get(CryptoService)).toMatchObject({
            pepper: '9d2b7f4a1c6e8035b2d4f6a8c0e1b3d5'
          });
        });

        it('should call the delay and custom middleware', async () => {
          const app = moduleRef.createNestApplication(new FastifyAdapter());
          await app.init();
          expect(configureMiddleware).toHaveBeenCalledOnce();
          expect(delay).toHaveBeenLastCalledWith({ responseDelay: 10 });
          await app.close();
        });
      });
    });

    describe('conditional imports', () => {
      let DebugModule: ReturnType<typeof vi.fn>;
      let init: (debug?: boolean) => Promise<TestingModule>;

      beforeAll(() => {
        DebugModule = vi.fn(function (this: any) {
          return;
        });
        init = (debug?: boolean) => {
          vi.stubEnv('DEBUG', debug?.toString() ?? '');
          return createModuleRef({
            imports: [
              {
                module: DebugModule,
                when: 'DEBUG'
              }
            ]
          });
        };
      });

      it('should not import the DebugModule if debug is undefined', async () => {
        await init();
        expect(DebugModule).not.toHaveBeenCalled();
      });

      it('should not import the DebugModule if debug is false', async () => {
        await init(false);
        expect(DebugModule).not.toHaveBeenCalled();
      });

      it('should import the DebugModule if debug is true', async () => {
        await init(true);
        expect(DebugModule).toHaveBeenCalledOnce();
      });
    });
  });
});
