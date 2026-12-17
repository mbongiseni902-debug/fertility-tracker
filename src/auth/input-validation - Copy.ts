// Input validation and sanitization (Lane B, FT-032)

export interface ValidationRule<T> {
  validate: (value: T) => boolean;
  message: string;
  code: string;
}

export interface SanitizationRule<T> {
  sanitize: (value: T) => T;
}

export interface ValidationConfig {
  maxStringLength: number;
  maxArrayLength: number;
  maxObjectDepth: number;
  maxPayloadSizeBytes: number;
  allowedHtmlTags: string[];
}

export const DEFAULT_VALIDATION_CONFIG: ValidationConfig = {
  maxStringLength: 10000,
  maxArrayLength: 1000,
  maxObjectDepth: 10,
  maxPayloadSizeBytes: 1024 * 1024,
  allowedHtmlTags: [],
};

const DANGEROUS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /javascript:/gi,
  /on\w+\s*=/gi,
  /<iframe/gi,
  /<object/gi,
  /<embed/gi,
  /<form/gi,
  /<input/gi,
  /<textarea/gi,
  /<select/gi,
  /expression\s*\(/gi,
  /vbscript:/gi,
  /data:/gi,
];

const SQL_INJECTION_PATTERNS = [
  /(\bunion\b.*\bselect\b)|(\bselect\b.*\bunion\b)/gi,
  /(\binsert\b|\bupdate\b|\bdelete\b|\bdrop\b|\balter\b|\bcreate\b)/gi,
  /(\bexec\b|\bexecute\b)/gi,
  /(\bdeclare\b|\bcast\b|\bconvert\b)/gi,
  /(--|\#|\/\*|\*\/)/g,
  /(\bor\b|\band\b)\s+\d+\s*=\s*\d+/gi,
];

export class InputValidator {
  private config: ValidationConfig;

  constructor(config: Partial<ValidationConfig> = {}) {
    this.config = { ...DEFAULT_VALIDATION_CONFIG, ...config };
  }

  validateString(value: unknown, fieldName: string, rules: ValidationRule<string>[] = []): string {
    if (typeof value !== 'string') {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be a string`, fieldName);
    }

    if (value.length > this.config.maxStringLength) {
      throw new ValidationError('STRING_TOO_LONG', `${fieldName} exceeds maximum length`, fieldName);
    }

    this.checkDangerousPatterns(value, fieldName);

    for (const rule of rules) {
      if (!rule.validate(value)) {
        throw new ValidationError(rule.code, rule.message, fieldName);
      }
    }

    return value;
  }

  validateEmail(value: unknown, fieldName: string): string {
    const email = this.validateString(value, fieldName, [
      { validate: v => v.length <= 254, message: 'Email too long', code: 'EMAIL_TOO_LONG' },
      { validate: v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), message: 'Invalid email format', code: 'INVALID_EMAIL_FORMAT' },
    ]);
    return email.toLowerCase().trim();
  }

  validatePassword(value: unknown, fieldName: string, minLength = 12, maxLength = 128): string {
    const password = this.validateString(value, fieldName, [
      { validate: v => v.length >= minLength, message: `Password must be at least ${minLength} characters`, code: 'WEAK_PASSWORD' },
      { validate: v => v.length <= maxLength, message: `Password too long (max ${maxLength})`, code: 'PASSWORD_TOO_LONG' },
      { validate: v => /[A-Z]/.test(v), message: 'Password must contain uppercase letter', code: 'WEAK_PASSWORD' },
      { validate: v => /[a-z]/.test(v), message: 'Password must contain lowercase letter', code: 'WEAK_PASSWORD' },
      { validate: v => /[0-9]/.test(v), message: 'Password must contain number', code: 'WEAK_PASSWORD' },
      { validate: v => /[^A-Za-z0-9]/.test(v), message: 'Password must contain special character', code: 'WEAK_PASSWORD' },
    ]);
    return password;
  }

  validateNumber(value: unknown, fieldName: string, min?: number, max?: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be a valid number`, fieldName);
    }
    if (min !== undefined && value < min) {
      throw new ValidationError('VALUE_TOO_SMALL', `${fieldName} must be at least ${min}`, fieldName);
    }
    if (max !== undefined && value > max) {
      throw new ValidationError('VALUE_TOO_LARGE', `${fieldName} must be at most ${max}`, fieldName);
    }
    return value;
  }

  validateInteger(value: unknown, fieldName: string, min?: number, max?: number): number {
    const num = this.validateNumber(value, fieldName, min, max);
    if (!Number.isInteger(num)) {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be an integer`, fieldName);
    }
    return num;
  }

  validateBoolean(value: unknown, fieldName: string): boolean {
    if (typeof value !== 'boolean') {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be a boolean`, fieldName);
    }
    return value;
  }

  validateDate(value: unknown, fieldName: string): string {
    const dateStr = this.validateString(value, fieldName);
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      throw new ValidationError('INVALID_DATE', `${fieldName} must be a valid ISO date`, fieldName);
    }
    return dateStr;
  }

  validateEnum<T extends string>(value: unknown, fieldName: string, allowedValues: T[]): T {
    const str = this.validateString(value, fieldName);
    if (!allowedValues.includes(str as T)) {
      throw new ValidationError('INVALID_VALUE', `${fieldName} must be one of: ${allowedValues.join(', ')}`, fieldName);
    }
    return str as T;
  }

  validateArray<T>(value: unknown, fieldName: string, itemValidator?: (item: unknown, index: string) => T): T[] {
    if (!Array.isArray(value)) {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be an array`, fieldName);
    }
    if (value.length > this.config.maxArrayLength) {
      throw new ValidationError('ARRAY_TOO_LONG', `${fieldName} exceeds maximum length`, fieldName);
    }
    if (itemValidator) {
      return value.map((item, index) => itemValidator(item, `${fieldName}[${index}]`));
    }
    return value as T[];
  }

  validateObject(value: unknown, fieldName: string, validator?: (obj: Record<string, unknown>) => void): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ValidationError('INVALID_TYPE', `${fieldName} must be an object`, fieldName);
    }
    this.checkObjectDepth(value as Record<string, unknown>, 0, fieldName);
    if (validator) {
      validator(value as Record<string, unknown>);
    }
    return value as Record<string, unknown>;
  }

  validatePayloadSize(payload: unknown): void {
    const size = new TextEncoder().encode(JSON.stringify(payload)).length;
    if (size > this.config.maxPayloadSizeBytes) {
      throw new ValidationError('PAYLOAD_TOO_LARGE', `Payload exceeds maximum size of ${this.config.maxPayloadSizeBytes} bytes`, 'payload');
    }
  }

  sanitizeString(value: string): string {
    let sanitized = value;
    for (const pattern of DANGEROUS_PATTERNS) {
      sanitized = sanitized.replace(pattern, '');
    }
    return sanitized;
  }

  sanitizeHtml(value: string): string {
    if (this.config.allowedHtmlTags.length === 0) {
      return this.sanitizeString(value);
    }
    // Basic HTML sanitization - in production, use DOMPurify
    return this.sanitizeString(value);
  }

  private checkDangerousPatterns(value: string, fieldName: string): void {
    for (const pattern of DANGEROUS_PATTERNS) {
      if (pattern.test(value)) {
        throw new ValidationError('DANGEROUS_CONTENT', `${fieldName} contains potentially dangerous content`, fieldName);
      }
    }
    for (const pattern of SQL_INJECTION_PATTERNS) {
      if (pattern.test(value)) {
        throw new ValidationError('SQL_INJECTION_ATTEMPT', `${fieldName} contains potential SQL injection`, fieldName);
      }
    }
  }

  private checkObjectDepth(obj: Record<string, unknown>, depth: number, fieldName: string): void {
    if (depth > this.config.maxObjectDepth) {
      throw new ValidationError('OBJECT_TOO_DEEP', `${fieldName} exceeds maximum nesting depth`, fieldName);
    }
    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        this.checkObjectDepth(value as Record<string, unknown>, depth + 1, fieldName);
      }
    }
  }
}

export class ValidationError extends Error {
  constructor(
    public code: string,
    message: string,
    public field: string
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function isValidationError(error: unknown): error is ValidationError {
  return error instanceof ValidationError;
}

export function createValidator(config?: Partial<ValidationConfig>): InputValidator {
  return new InputValidator(config);
}

export const validator = createValidator();

export interface ValidationSchema {
  [field: string]: {
    type: 'string' | 'email' | 'password' | 'number' | 'integer' | 'boolean' | 'date' | 'enum' | 'array' | 'object';
    required?: boolean;
    min?: number;
    max?: number;
    allowedValues?: string[];
    itemValidator?: (item: unknown, index: string) => unknown;
    objectValidator?: (obj: Record<string, unknown>) => void;
    customRules?: ValidationRule<unknown>[];
  };
}

export function validateAgainstSchema(data: Record<string, unknown>, schema: ValidationSchema, validator: InputValidator = createValidator()): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [field, rules] of Object.entries(schema)) {
    const value = data[field];

    if (rules.required && (value === undefined || value === null)) {
      throw new ValidationError('REQUIRED_FIELD', `${field} is required`, field);
    }

    if (value === undefined || value === null) {
      continue;
    }

    switch (rules.type) {
      case 'string':
        result[field] = validator.validateString(value, field, rules.customRules as ValidationRule<string>[]);
        break;
      case 'email':
        result[field] = validator.validateEmail(value, field);
        break;
      case 'password':
        result[field] = validator.validatePassword(value, field, rules.min, rules.max);
        break;
      case 'number':
        result[field] = validator.validateNumber(value, field, rules.min, rules.max);
        break;
      case 'integer':
        result[field] = validator.validateInteger(value, field, rules.min, rules.max);
        break;
      case 'boolean':
        result[field] = validator.validateBoolean(value, field);
        break;
      case 'date':
        result[field] = validator.validateDate(value, field);
        break;
      case 'enum':
        result[field] = validator.validateEnum(value, field, rules.allowedValues || []);
        break;
      case 'array':
        result[field] = validator.validateArray(value, field, rules.itemValidator);
        break;
      case 'object':
        result[field] = validator.validateObject(value, field, rules.objectValidator);
        break;
    }
  }

  return result;
}