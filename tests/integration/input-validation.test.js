// Input validation tests (Lane B, FT-036)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InputValidator, ValidationError, isValidationError, createValidator, validateAgainstSchema } from '../../src/auth/input-validation';

test('InputValidator: validates strings', (t) => {
  const validator = createValidator();

  const result = validator.validateString('hello', 'field');
  assert.equal(result, 'hello');
});

test('InputValidator: rejects non-strings', (t) => {
  const validator = createValidator();

  assert.throws(
    () => validator.validateString(123, 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );
});

test('InputValidator: enforces max length', (t) => {
  const validator = createValidator({ maxStringLength: 10 });

  assert.throws(
    () => validator.validateString('a'.repeat(11), 'field'),
    (err) => err instanceof ValidationError && err.code === 'STRING_TOO_LONG'
  );
});

test('InputValidator: validates email', (t) => {
  const validator = createValidator();

  assert.equal(validator.validateEmail('test@example.com', 'email'), 'test@example.com');
  assert.equal(validator.validateEmail('Test@Example.COM', 'email'), 'test@example.com');

  assert.throws(
    () => validator.validateEmail('invalid', 'email'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_EMAIL_FORMAT'
  );
});

test('InputValidator: validates password', (t) => {
  const validator = createValidator();

  assert.throws(
    () => validator.validatePassword('weak', 'password'),
    (err) => err instanceof ValidationError && err.code === 'WEAK_PASSWORD'
  );

  assert.throws(
    () => validator.validatePassword('nouppercase123!', 'password'),
    (err) => err instanceof ValidationError && err.code === 'WEAK_PASSWORD'
  );

  assert.throws(
    () => validator.validatePassword('NOLOWERCASE123!', 'password'),
    (err) => err instanceof ValidationError && err.code === 'WEAK_PASSWORD'
  );

  const valid = validator.validatePassword('ValidPass123!', 'password');
  assert.equal(valid, 'ValidPass123!');
});

test('InputValidator: validates numbers', (t) => {
  const validator = createValidator();

  assert.equal(validator.validateNumber(42, 'field'), 42);
  assert.equal(validator.validateNumber(3.14, 'field'), 3.14);

  assert.throws(
    () => validator.validateNumber('not-a-number', 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );

  assert.throws(
    () => validator.validateNumber(5, 'field', 10),
    (err) => err instanceof ValidationError && err.code === 'VALUE_TOO_SMALL'
  );
});

test('InputValidator: validates integers', (t) => {
  const validator = createValidator();

  assert.equal(validator.validateInteger(42, 'field'), 42);

  assert.throws(
    () => validator.validateInteger(3.14, 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );
});

test('InputValidator: validates booleans', (t) => {
  const validator = createValidator();

  assert.equal(validator.validateBoolean(true, 'field'), true);
  assert.equal(validator.validateBoolean(false, 'field'), false);

  assert.throws(
    () => validator.validateBoolean('true', 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );
});

test('InputValidator: validates enums', (t) => {
  const validator = createValidator();

  assert.equal(validator.validateEnum('a', 'field', ['a', 'b', 'c']), 'a');

  assert.throws(
    () => validator.validateEnum('d', 'field', ['a', 'b', 'c']),
    (err) => err instanceof ValidationError && err.code === 'INVALID_VALUE'
  );
});

test('InputValidator: validates arrays', (t) => {
  const validator = createValidator();

  const result = validator.validateArray([1, 2, 3], 'field');
  assert.deepEqual(result, [1, 2, 3]);

  assert.throws(
    () => validator.validateArray('not-array', 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );
});

test('InputValidator: validates objects', (t) => {
  const validator = createValidator();

  const result = validator.validateObject({ a: 1 }, 'field');
  assert.deepEqual(result, { a: 1 });

  assert.throws(
    () => validator.validateObject('not-object', 'field'),
    (err) => err instanceof ValidationError && err.code === 'INVALID_TYPE'
  );
});

test('InputValidator: detects dangerous patterns', (t) => {
  const validator = createValidator();

  assert.throws(
    () => validator.validateString('<script>alert(1)</script>', 'field'),
    (err) => err instanceof ValidationError && err.code === 'DANGEROUS_CONTENT'
  );

  assert.throws(
    () => validator.validateString('javascript:alert(1)', 'field'),
    (err) => err instanceof ValidationError && err.code === 'DANGEROUS_CONTENT'
  );

  assert.throws(
    () => validator.validateString('onload=alert(1)', 'field'),
    (err) => err instanceof ValidationError && err.code === 'DANGEROUS_CONTENT'
  );
});

test('InputValidator: detects SQL injection patterns', (t) => {
  const validator = createValidator();

  assert.throws(
    () => validator.validateString("' OR 1=1 --", 'field'),
    (err) => err instanceof ValidationError && err.code === 'SQL_INJECTION_ATTEMPT'
  );

  assert.throws(
    () => validator.validateString('UNION SELECT * FROM users', 'field'),
    (err) => err instanceof ValidationError && err.code === 'SQL_INJECTION_ATTEMPT'
  );
});

test('InputValidator: sanitizes strings', (t) => {
  const validator = createValidator();

  const sanitized = validator.sanitizeString('<script>alert(1)</script>hello');
  assert.ok(!sanitized.includes('<script>'));
  assert.ok(sanitized.includes('hello'));
});

test('InputValidator: validates payload size', (t) => {
  const validator = createValidator({ maxPayloadSizeBytes: 100 });

  validator.validatePayloadSize({ small: 'data' });

  assert.throws(
    () => validator.validatePayloadSize({ large: 'x'.repeat(200) }),
    (err) => err instanceof ValidationError && err.code === 'PAYLOAD_TOO_LARGE'
  );
});

test('isValidationError type guard works', (t) => {
  assert.ok(isValidationError(new ValidationError('CODE', 'msg', 'field')));
  assert.ok(!isValidationError(new Error('regular')));
  assert.ok(!isValidationError(null));
});

test('validateAgainstSchema validates complex objects', (t) => {
  const validator = createValidator();
  const schema = {
    email: { type: 'email', required: true },
    password: { type: 'password', required: true, min: 12 },
    age: { type: 'integer', required: false, min: 18 },
    role: { type: 'enum', required: true, allowedValues: ['user', 'admin'] },
    tags: { type: 'array', required: false },
    metadata: { type: 'object', required: false },
  };

  const data = {
    email: 'test@example.com',
    password: 'ValidPass123!',
    age: 25,
    role: 'user',
    tags: ['a', 'b'],
    metadata: { key: 'value' },
  };

  const result = validateAgainstSchema(data, schema, validator);
  assert.equal(result.email, 'test@example.com');
  assert.equal(result.password, 'ValidPass123!');
  assert.equal(result.age, 25);
  assert.equal(result.role, 'user');
});

test('validateAgainstSchema rejects missing required fields', (t) => {
  const validator = createValidator();
  const schema = {
    email: { type: 'email', required: true },
  };

  assert.throws(
    () => validateAgainstSchema({}, schema, validator),
    (err) => err instanceof ValidationError && err.code === 'REQUIRED_FIELD'
  );
});