// Structured logging with sensitive field redaction (Lane B, FT-031)

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context: Record<string, unknown>;
  requestId?: string;
  userId?: string;
  sessionId?: string;
  durationMs?: number;
  error?: {
    name: string;
    message: string;
    stack?: string;
    code?: string;
  };
}

export interface LoggerConfig {
  minLevel: LogLevel;
  redactFields: string[];
  maxContextSize: number;
  enableConsole: boolean;
  enableRemote: boolean;
  remoteEndpoint?: string;
  remoteBatchSize: number;
  remoteFlushIntervalMs: number;
}

export const DEFAULT_LOGGER_CONFIG: LoggerConfig = {
  minLevel: 'info',
  redactFields: [
    'password',
    'passwordHash',
    'salt',
    'token',
    'refreshToken',
    'resetToken',
    'verificationToken',
    'authorization',
    'cookie',
    'sessionId',
    'apiKey',
    'secret',
    'privateKey',
    'creditCard',
    'ssn',
    'dateOfBirth',
    'phoneNumber',
    'address',
  ],
  maxContextSize: 10000,
  enableConsole: true,
  enableRemote: false,
  remoteBatchSize: 10,
  remoteFlushIntervalMs: 5000,
};

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
};

export class StructuredLogger {
  private config: LoggerConfig;
  private buffer: LogEntry[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private requestIdCounter = 0;

  constructor(config: Partial<LoggerConfig> = {}) {
    this.config = { ...DEFAULT_LOGGER_CONFIG, ...config };
    this.startFlushTimer();
  }

  private startFlushTimer(): void {
    if (this.config.enableRemote && this.config.remoteEndpoint) {
      this.flushTimer = setInterval(() => this.flush(), this.config.remoteFlushIntervalMs);
    }
  }

  private shouldLog(level: LogLevel): boolean {
    return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[this.config.minLevel];
  }

  private redactContext(context: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(context)) {
      const lowerKey = key.toLowerCase();
      const shouldRedact = this.config.redactFields.some(
        field => lowerKey.includes(field.toLowerCase())
      );

      if (shouldRedact) {
        result[key] = '[REDACTED]';
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        result[key] = this.redactContext(value as Record<string, unknown>);
      } else if (Array.isArray(value)) {
        result[key] = value.map(v =>
          v && typeof v === 'object' ? this.redactContext(v as Record<string, unknown>) : v
        );
      } else {
        result[key] = value;
      }
    }

    return result;
  }

  private truncateContext(context: Record<string, unknown>): Record<string, unknown> {
    const json = JSON.stringify(context);
    if (json.length <= this.config.maxContextSize) {
      return context;
    }

    const result: Record<string, unknown> = {};
    let currentSize = 0;

    for (const [key, value] of Object.entries(context)) {
      const entryJson = JSON.stringify({ [key]: value });
      if (currentSize + entryJson.length > this.config.maxContextSize) {
        result[key] = '[TRUNCATED]';
      } else {
        result[key] = value;
        currentSize += entryJson.length;
      }
    }

    return result;
  }

  private generateRequestId(): string {
    return `req_${Date.now()}_${++this.requestIdCounter}_${crypto.randomUUID().slice(0, 8)}`;
  }

  log(level: LogLevel, message: string, context: Record<string, unknown> = {}): void {
    if (!this.shouldLog(level)) return;

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      context: this.truncateContext(this.redactContext(context)),
      requestId: this.generateRequestId(),
    };

    if (this.config.enableConsole) {
      this.logToConsole(entry);
    }

    if (this.config.enableRemote) {
      this.buffer.push(entry);
    }
  }

  private logToConsole(entry: LogEntry): void {
    const prefix = `[${entry.timestamp}] [${entry.level.toUpperCase()}]`;
    const contextStr = Object.keys(entry.context).length > 0
      ? JSON.stringify(entry.context, null, 2)
      : '';

    switch (entry.level) {
      case 'debug':
        console.debug(prefix, entry.message, contextStr);
        break;
      case 'info':
        console.info(prefix, entry.message, contextStr);
        break;
      case 'warn':
        console.warn(prefix, entry.message, contextStr);
        break;
      case 'error':
      case 'fatal':
        console.error(prefix, entry.message, contextStr);
        if (entry.error) {
          console.error('Error details:', entry.error);
        }
        break;
    }
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this.log('debug', message, context);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.log('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.log('warn', message, context);
  }

  error(message: string, error?: Error | unknown, context?: Record<string, unknown>): void {
    const errorInfo = error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : error
      ? { name: 'UnknownError', message: String(error) }
      : undefined;

    this.log('error', message, { ...context, error: errorInfo });
  }

  fatal(message: string, error?: Error | unknown, context?: Record<string, unknown>): void {
    const errorInfo = error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : error
      ? { name: 'UnknownError', message: String(error) }
      : undefined;

    this.log('fatal', message, { ...context, error: errorInfo });
  }

  logRequest(
    method: string,
    url: string,
    statusCode: number,
    durationMs: number,
    context: Record<string, unknown> = {}
  ): void {
    const level: LogLevel = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
    this.log(level, `${method} ${url}`, {
      ...context,
      method,
      url,
      statusCode,
      durationMs,
    });
  }

  logError(
    error: Error,
    context: Record<string, unknown> = {},
    level: LogLevel = 'error'
  ): void {
    this.log(level, error.message, {
      ...context,
      error: {
        name: error.name,
        message: error.message,
        stack: error.stack,
      },
    });
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0 || !this.config.enableRemote || !this.config.remoteEndpoint) {
      return;
    }

    const batch = this.buffer.splice(0, this.config.remoteBatchSize);

    try {
      await fetch(this.config.remoteEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logs: batch }),
      });
    } catch {
      this.buffer.unshift(...batch);
    }
  }

  setMinLevel(level: LogLevel): void {
    this.config.minLevel = level;
  }

  addRedactField(field: string): void {
    if (!this.config.redactFields.includes(field)) {
      this.config.redactFields.push(field);
    }
  }

  destroy(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flush();
  }
}

export function createLogger(config?: Partial<LoggerConfig>): StructuredLogger {
  return new StructuredLogger(config);
}

export const logger = createLogger();

export function createRequestLogger(requestId?: string): StructuredLogger {
  return createLogger({
    minLevel: 'debug',
    redactFields: DEFAULT_LOGGER_CONFIG.redactFields,
  });
}

export interface RequestLoggingMiddleware {
  (request: Request, next: () => Promise<Response>): Promise<Response>;
}

export function createRequestLoggingMiddleware(logger: StructuredLogger): RequestLoggingMiddleware {
  return async (request, next) => {
    const startTime = performance.now();
    const requestId = request.headers.get('x-request-id') || crypto.randomUUID();

    logger.info('Incoming request', {
      requestId,
      method: request.method,
      url: request.url,
      userAgent: request.headers.get('user-agent'),
      ip: request.headers.get('x-forwarded-for') || 'unknown',
    });

    try {
      const response = await next();
      const durationMs = performance.now() - startTime;

      logger.logRequest(request.method, request.url, response.status, durationMs, {
        requestId,
      });

      return response;
    } catch (error) {
      const durationMs = performance.now() - startTime;
      logger.error('Request failed', error as Error, {
        requestId,
        method: request.method,
        url: request.url,
        durationMs,
      });
      throw error;
    }
  };
}