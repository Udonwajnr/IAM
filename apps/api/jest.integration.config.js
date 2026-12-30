export default {
  testEnvironment: 'node',
  transform: {},
  testMatch: ['<rootDir>/test/integration/**/*.test.js'],
  globalSetup: '<rootDir>/test/integration/support/global-setup.js',
  globalTeardown: '<rootDir>/test/integration/support/global-teardown.js',
};
