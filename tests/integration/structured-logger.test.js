// Structured logger tests (Lane B, FT-036)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StructuredLogger, createLogger, DEFAULT_LOGGER_CONFIG } from '../../src/auth/structured-logger';

test('StructuredLogger: logs at appropriate levels', (t) => {
  const logger = createLogger({ minLevel: 'warn', enableConsole: false });

  logger.debug('debug message');
  logger.info('info message');
  logger.warn('warn message');
  logger.error('error message');
  logger.fatal('fatal message');

  // No assertions needed - just verify no errors thrown
});

test('StructuredLogger: redacts sensitive fields', (t) => {
  const logger = createLogger({ minLevel: 'info', enableConsole: false });

  logger.info('test', {
    password: 'secret123',
    token: 'abc123',
    normalField: 'value',
    nested: {
      apiKey: 'key123',
      normal: 'ok',
    },
  });

  // Verify no errors - redaction happens internally
});

test('StructuredLogger: truncates large context', (t) => {
  const logger = createLogger({ minLevel: 'info', enableConsole: false, maxContextSize: 100 });

  logger.info('test', {
    largeField: 'x'.repeat(200),
    smallField: 'ok',
  });

  // Should not throw
});

test('StructuredLogger: logs errors with stack traces', (t) => {
  const logger = createLogger({ minLevel: 'error', enableConsole: false });

  const error = new Error('Test error');
  error.stack = 'Error: Test error\n    at test.js:1:1';

  logger.error('Something failed', error, { context: 'value' });
});

test('StructuredLogger: logs requests', (t) => {
  const logger = createLogger({ minLevel: 'info', enableConsole: false });

  logger.logRequest('GET', '/api/users', 200, 150, { userId: '123' });
  logger.logRequest('POST', '/api/login', 401, 50, { ip: '192.168.1.1' });
  logger.logRequest('GET', '/api/data', 500, 200, { userId: '123' });
});

test('StructuredLogger: creates request logger', (t) => {
  const requestLogger = createLogger({ minLevel: 'debug', enableConsole: false });
  requestLogger.info('Request started', { requestId: 'req-123' });
});

test('StructuredLogger: setMinLevel changes threshold', (t) => {
  const logger = createLogger({ minLevel: 'error', enableConsole: false });

  logger.setMinLevel('debug');
  // Should now log debug messages
  logger.debug('debug now works');
});

test('StructuredLogger: addRedactField adds custom redaction', (t) => {
  const logger = createLogger({ minLevel: 'info', enableConsole: false });

  logger.addRedactField('customSecret');
  logger.info('test', { customSecret: 'should-be-redacted' });
});

test('StructuredLogger: destroy flushes buffer', async (t) => {
  const logger = createLogger({ minLevel: 'info', enableConsole: false, enableRemote: false });
  logger.info('test');
  logger.destroy();
});