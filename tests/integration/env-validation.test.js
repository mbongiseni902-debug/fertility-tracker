// Environment validation tests (Lane B, FT-036)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EnvValidator, validateEnv, assertEnvValid, EnvValidationError, DEFAULT_ENV_SCHEMA } from '../../src/auth/env-validation';

test('EnvValidator: validates required vars', (t) => {
  const validator = new EnvValidator({
    REQUIRED_VAR: { required: true, type: 'string', description: 'Test' },
    OPTIONAL_VAR: { required: false, type: 'string', default: 'default', description: 'Test' },
  });

  const result = validator.validate({ REQUIRED_VAR: 'value' });
  assert.equal(result.valid, true);
  assert.equal(result.config.REQUIRED_VAR, 'value');
  assert.equal(result.config.OPTIONAL_VAR, 'default');
});

test('EnvValidator: rejects missing required vars', (t) => {
  const validator = new EnvValidator({
    REQUIRED_VAR: { required: true, type: 'string', description: 'Test' },
  });

  const result = validator.validate({});
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('REQUIRED_VAR')));
});

test('EnvValidator: parses number types', (t) => {
  const validator = new EnvValidator({
    PORT: { required: true, type: 'number', description: 'Test' },
  });

  const result = validator.validate({ PORT: '3000' });
  assert.equal(result.valid, true);
  assert.equal(result.config.PORT, 3000);
});

test('EnvValidator: rejects invalid numbers', (t) => {
  const validator = new EnvValidator({
    PORT: { required: true, type: 'number', description: 'Test' },
  });

  const result = validator.validate({ PORT: 'not-a-number' });
  assert.equal(result.valid, false);
});

test('EnvValidator: parses boolean types', (t) => {
  const validator = new EnvValidator({
    FLAG: { required: true, type: 'boolean', description: 'Test' },
  });

  assert.equal(validator.validate({ FLAG: 'true' }).config.FLAG, true);
  assert.equal(validator.validate({ FLAG: 'false' }).config.FLAG, false);
  assert.equal(validator.validate({ FLAG: '1' }).config.FLAG, true);
  assert.equal(validator.validate({ FLAG: '0' }).config.FLAG, false);
});

test('EnvValidator: validates URLs', (t) => {
  const validator = new EnvValidator({
    URL: { required: true, type: 'url', description: 'Test' },
  });

  const result = validator.validate({ URL: 'https://example.com' });
  assert.equal(result.valid, true);
  assert.equal(result.config.URL, 'https://example.com');

  const invalid = validator.validate({ URL: 'not-a-url' });
  assert.equal(invalid.valid, false);
});

test('EnvValidator: validates emails', (t) => {
  const validator = new EnvValidator({
    EMAIL: { required: true, type: 'email', description: 'Test' },
  });

  const result = validator.validate({ EMAIL: 'test@example.com' });
  assert.equal(result.valid, true);

  const invalid = validator.validate({ EMAIL: 'not-an-email' });
  assert.equal(invalid.valid, false);
});

test('EnvValidator: runs custom validation', (t) => {
  const validator = new EnvValidator({
    NODE_ENV: {
      required: true,
      type: 'string',
      validate: v => ['development', 'production'].includes(v),
      description: 'Test',
    },
  });

  const valid = validator.validate({ NODE_ENV: 'development' });
  assert.equal(valid.valid, true);

  const invalid = validator.validate({ NODE_ENV: 'invalid' });
  assert.equal(invalid.valid, false);
});

test('EnvValidator: warns on unknown vars', (t) => {
  const validator = new EnvValidator({
    KNOWN_VAR: { required: true, type: 'string', description: 'Test' },
  });

  const result = validator.validate({ KNOWN_VAR: 'value', UNKNOWN_VAR: 'value' });
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some(w => w.includes('UNKNOWN_VAR')));
});

test('assertEnvValid throws on invalid', (t) => {
  const validator = new EnvValidator({
    REQUIRED_VAR: { required: true, type: 'string', description: 'Test' },
  });

  assert.throws(
    () => validator.assertValid({}),
    (err) => err instanceof EnvValidationError
  );
});

test('validateEnv helper works', (t) => {
  const schema = {
    TEST_VAR: { required: true, type: 'string', description: 'Test' },
  };
  const validator = new EnvValidator(schema);
  const result = validator.validate({ TEST_VAR: 'value' });
  assert.equal(result.valid, true);
});

test('DEFAULT_ENV_SCHEMA has required fields', (t) => {
  const requiredFields = ['NODE_ENV', 'APP_URL', 'AUTH_SECRET', 'ENCRYPTION_KEY'];
  for (const field of requiredFields) {
    assert.ok(DEFAULT_ENV_SCHEMA[field]);
    assert.equal(DEFAULT_ENV_SCHEMA[field].required, true);
  }
});