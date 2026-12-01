// Jest runs the tsc-compiled tests in .test-build (see `pretest`), so there is no
// transformer and type checking stays with tsc. The suite is native ESM, which is
// why `npm test` starts Node with --experimental-vm-modules.

/** @type {import('jest').Config} */
export default {
  testEnvironment: 'node',
  roots: ['<rootDir>/.test-build/test'],
  testMatch: ['**/*.test.js'],
  transform: {},
  // The daemon and hook tests spawn real processes and wait up to 10 s for them.
  testTimeout: 20_000,
};
