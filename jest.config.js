/**
 * Jest configuration.
 *
 * Coverage is gated per path rather than as one global number. Note that Jest
 * EXCLUDES path-gated files from the `global` bucket, so `global` here measures
 * only what is left after the three gated areas — which is why its floor is
 * modest and why that is not a lowered standard.
 *
 * What computes or validates anything is gated hard:
 *   src/scoring/            the deterministic core — every figure comes from here
 *   src/ingest/validate.ts  the single gate all three ingestion channels pass
 *   src/registry/registry.ts  taxonomy as data — drives form, uploads and API
 *
 * The remainder is the HTTP layer and the database-backed services. Those are
 * exercised by the API smoke step in CI, which boots the service against a real
 * Postgres, runs the migrations twice, ingests through the API and asserts an
 * unauthenticated write is refused. Proper integration tests for them are
 * tracked as a known limitation in the README rather than met here with hollow
 * controller tests written only to move a percentage.
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testRegex: '.*\\.spec\\.ts$',
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/main.ts',
    '!src/**/*.module.ts',
    // Thin HTTP wrappers over the services below; covered by the CI smoke step.
    '!src/**/*.controller.ts',
    // Connection pool and migration runner; covered by the CI idempotency step.
    '!src/platform/db/**',
  ],
  coverageThreshold: {
    './src/scoring/': { statements: 85, lines: 85, branches: 60, functions: 85 },
    './src/ingest/validate.ts': { statements: 85, lines: 85, branches: 75, functions: 95 },
    './src/registry/registry.ts': { statements: 90, lines: 95 },
    // The database-backed service layer awaiting integration tests. This is a
    // regression floor on untested code, not a quality target — see README
    // limitations. Raise it as integration tests land.
    global: { statements: 12, lines: 12 },
  },
  moduleFileExtensions: ['ts', 'js', 'json'],
};
