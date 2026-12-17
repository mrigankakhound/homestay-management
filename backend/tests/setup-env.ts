// Ensure test suite always uses homestay_test_db and never touches development or Neon production DB
process.env.NODE_ENV = 'test';
const testDbUrl =
  process.env.TEST_DATABASE_URL ||
  'postgresql://postgres:123456789@localhost:5432/homestay_test_db?schema=public';

if (testDbUrl.includes('neon.tech')) {
  throw new Error('Safety abort: test suite must never run against a Neon database.');
}

process.env.DATABASE_URL = testDbUrl;
process.env.DATABASE_URL_UNPOOLED = testDbUrl;
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_vitest_suite_123456';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_vitest_suite_123456';
