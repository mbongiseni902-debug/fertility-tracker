// Environment variable validation (Lane B, FT-033)

export interface EnvSchema {
  [key: string]: {
    required: boolean;
    type: 'string' | 'number' | 'boolean' | 'url' | 'email';
    default?: string;
    validate?: (value: string) => boolean;
    description: string;
    sensitive?: boolean;
  };
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  config: Record<string, unknown>;
}

export const DEFAULT_ENV_SCHEMA: EnvSchema = {
  NODE_ENV: {
    required: true,
    type: 'string',
    default: 'development',
    validate: v => ['development', 'production', 'test'].includes(v),
    description: 'Application environment',
  },
  APP_NAME: {
    required: false,
    type: 'string',
    default: 'Fertility Tracker',
    description: 'Application name',
  },
  APP_URL: {
    required: true,
    type: 'url',
    description: 'Base URL of the application',
  },
  API_URL: {
    required: false,
    type: 'url',
    description: 'API base URL',
  },
  AUTH_SECRET: {
    required: true,
    type: 'string',
    validate: v => v.length >= 32,
    description: 'Secret key for authentication tokens',
    sensitive: true,
  },
  ENCRYPTION_KEY: {
    required: true,
    type: 'string',
    validate: v => v.length === 32 || v.length === 64,
    description: 'Encryption key for sensitive data (32 or 64 chars)',
    sensitive: true,
  },
  DATABASE_URL: {
    required: false,
    type: 'url',
    description: 'Database connection URL',
    sensitive: true,
  },
  REDIS_URL: {
    required: false,
    type: 'url',
    description: 'Redis connection URL',
    sensitive: true,
  },
  EMAIL_PROVIDER: {
    required: false,
    type: 'string',
    validate: v => ['smtp', 'sendgrid', 'mailgun', 'postmark'].includes(v),
    description: 'Email service provider',
  },
  SMTP_HOST: {
    required: false,
    type: 'string',
    description: 'SMTP server host',
  },
  SMTP_PORT: {
    required: false,
    type: 'number',
    default: '587',
    validate: v => Number(v) > 0 && Number(v) <= 65535,
    description: 'SMTP server port',
  },
  SMTP_USER: {
    required: false,
    type: 'string',
    description: 'SMTP username',
    sensitive: true,
  },
  SMTP_PASS: {
    required: false,
    type: 'string',
    description: 'SMTP password',
    sensitive: true,
  },
  EMAIL_FROM: {
    required: false,
    type: 'email',
    description: 'Default from email address',
  },
  AI_PROXY_URL: {
    required: false,
    type: 'url',
    description: 'AI proxy service URL',
  },
  AI_PROXY_KEY: {
    required: false,
    type: 'string',
    description: 'AI proxy API key',
    sensitive: true,
  },
  RATE_LIMIT_WINDOW_MS: {
    required: false,
    type: 'number',
    default: '900000',
    validate: v => Number(v) > 0,
    description: 'Rate limit window in milliseconds',
  },
  RATE_LIMIT_MAX_REQUESTS: {
    required: false,
    type: 'number',
    default: '100',
    validate: v => Number(v) > 0,
    description: 'Maximum requests per rate limit window',
  },
  SESSION_DURATION_MS: {
    required: false,
    type: 'number',
    default: '1800000',
    validate: v => Number(v) > 0,
    description: 'Session duration in milliseconds',
  },
  REFRESH_TOKEN_DURATION_MS: {
    required: false,
    type: 'number',
    default: '604800000',
    validate: v => Number(v) > 0,
    description: 'Refresh token duration in milliseconds',
  },
  MAX_CONCURRENT_SESSIONS: {
    required: false,
    type: 'number',
    default: '5',
    validate: v => Number(v) > 0,
    description: 'Maximum concurrent sessions per user',
  },
  LOG_LEVEL: {
    required: false,
    type: 'string',
    default: 'info',
    validate: v => ['debug', 'info', 'warn', 'error'].includes(v),
    description: 'Minimum log level',
  },
  ENABLE_PUSH_NOTIFICATIONS: {
    required: false,
    type: 'boolean',
    default: 'true',
    description: 'Enable push notifications',
  },
  VAPID_PUBLIC_KEY: {
    required: false,
    type: 'string',
    description: 'VAPID public key for push notifications',
    sensitive: true,
  },
  VAPID_PRIVATE_KEY: {
    required: false,
    type: 'string',
    description: 'VAPID private key for push notifications',
    sensitive: true,
  },
  SENTRY_DSN: {
    required: false,
    type: 'url',
    description: 'Sentry DSN for error tracking',
    sensitive: true,
  },
};

export class EnvValidator {
  private schema: EnvSchema;
  private validated = false;

  constructor(schema: EnvSchema = DEFAULT_ENV_SCHEMA) {
    this.schema = schema;
  }

  validate(env: Record<string, string | undefined> = process.env): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const config: Record<string, unknown> = {};

    for (const [key, rule] of Object.entries(this.schema)) {
      const value = env[key];

      if (value === undefined || value === '') {
        if (rule.required) {
          errors.push(`Required environment variable ${key} is not set`);
        } else if (rule.default !== undefined) {
          config[key] = this.parseValue(rule.default, rule.type);
        }
        continue;
      }

      try {
        const parsed = this.parseValue(value, rule.type);
        if (rule.validate && !rule.validate(value)) {
          errors.push(`Environment variable ${key} failed validation`);
        } else {
          config[key] = parsed;
        }
      } catch (error) {
        errors.push(`Environment variable ${key}: ${error instanceof Error ? error.message : 'Invalid value'}`);
      }
    }

    for (const key of Object.keys(env)) {
      if (!this.schema[key]) {
        warnings.push(`Unknown environment variable: ${key}`);
      }
    }

    this.validated = true;

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      config,
    };
  }

  private parseValue(value: string, type: EnvSchema[string]['type']): unknown {
    switch (type) {
      case 'number':
        const num = Number(value);
        if (isNaN(num)) throw new Error('Not a valid number');
        return num;
      case 'boolean':
        return value.toLowerCase() === 'true' || value === '1';
      case 'url':
        new URL(value);
        return value;
      case 'email':
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          throw new Error('Not a valid email');
        }
        return value;
      case 'string':
      default:
        return value;
    }
  }

  getConfig(): Record<string, unknown> | null {
    if (!this.validated) {
      return null;
    }
    return this.validate().config;
  }

  assertValid(env?: Record<string, string | undefined>): void {
    const result = this.validate(env);
    if (!result.valid) {
      throw new EnvValidationError(result.errors);
    }
  }
}

export class EnvValidationError extends Error {
  constructor(public errors: string[]) {
    super(`Environment validation failed:\n${errors.join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

export function createEnvValidator(schema?: EnvSchema): EnvValidator {
  return new EnvValidator(schema);
}

export function validateEnv(env?: Record<string, string | undefined>): ValidationResult {
  const validator = createEnvValidator();
  return validator.validate(env);
}

export function assertEnvValid(env?: Record<string, string | undefined>): void {
  const validator = createEnvValidator();
  validator.assertValid(env);
}

export function getEnvConfig(): Record<string, unknown> {
  const validator = createEnvValidator();
  const result = validator.validate();
  if (!result.valid) {
    throw new EnvValidationError(result.errors);
  }
  return result.config;
}