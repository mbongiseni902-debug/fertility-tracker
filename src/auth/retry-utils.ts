// Idempotency and retry/backoff utilities (Lane B, FT-029)

export interface RetryConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
  jitter: boolean;
  retryableStatuses: number[];
  retryableErrors: string[];
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2,
  jitter: true,
  retryableStatuses: [408, 429, 500, 502, 503, 504],
  retryableErrors: ['NETWORK_ERROR', 'TIMEOUT', 'ECONNRESET', 'ETIMEDOUT'],
};

export interface IdempotencyKey {
  key: string;
  createdAt: number;
  expiresAt: number;
  response?: unknown;
}

export interface RequestOptions<T> {
  idempotencyKey?: string;
  retryConfig?: Partial<RetryConfig>;
  onRetry?: (attempt: number, error: Error) => void;
  signal?: AbortSignal;
}

const IDEMPOTENCY_STORE = new Map<string, IdempotencyKey>();
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function generateIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function isRetryableError(error: unknown, config: RetryConfig): boolean {
  if (error instanceof Response) {
    return config.retryableStatuses.includes(error.status);
  }
  if (error instanceof Error) {
    return config.retryableErrors.some(e => error.message.includes(e) || error.name.includes(e));
  }
  return false;
}

function calculateDelay(attempt: number, config: RetryConfig): number {
  const delay = Math.min(
    config.baseDelayMs * Math.pow(config.backoffMultiplier, attempt),
    config.maxDelayMs
  );
  if (config.jitter) {
    return delay * (0.5 + Math.random() * 0.5);
  }
  return delay;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  config: Partial<RetryConfig> = {},
  onRetry?: (attempt: number, error: Error) => void
): Promise<T> {
  const retryConfig = { ...DEFAULT_RETRY_CONFIG, ...config };
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retryConfig.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (attempt === retryConfig.maxRetries) {
        break;
      }

      if (!isRetryableError(error, retryConfig)) {
        throw lastError;
      }

      if (onRetry) {
        onRetry(attempt + 1, lastError);
      }

      const delay = calculateDelay(attempt, retryConfig);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

export async function withIdempotency<T>(
  key: string | undefined,
  fn: () => Promise<T>,
  options: { ttlMs?: number } = {}
): Promise<T> {
  const idempotencyKey = key || generateIdempotencyKey();
  const now = Date.now();
  const ttl = options.ttlMs || IDEMPOTENCY_TTL_MS;

  const existing = IDEMPOTENCY_STORE.get(idempotencyKey);
  if (existing && existing.expiresAt > now) {
    if (existing.response !== undefined) {
      return existing.response as T;
    }
  }

  const result = await fn();

  IDEMPOTENCY_STORE.set(idempotencyKey, {
    key: idempotencyKey,
    createdAt: now,
    expiresAt: now + ttl,
    response: result,
  });

  cleanupIdempotencyStore();

  return result;
}

function cleanupIdempotencyStore(): void {
  const now = Date.now();
  for (const [key, value] of IDEMPOTENCY_STORE.entries()) {
    if (value.expiresAt <= now) {
      IDEMPOTENCY_STORE.delete(key);
    }
  }
}

export function createIdempotentRequest<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<T>,
  options: { keyGenerator?: (...args: Args) => string; ttlMs?: number } = {}
): (...args: Args) => Promise<T> {
  return async (...args: Args) => {
    const key = options.keyGenerator ? options.keyGenerator(...args) : undefined;
    return withIdempotency(key, () => fn(...args), { ttlMs: options.ttlMs });
  };
}

export class RetryableRequest {
  private config: RetryConfig;
  private abortController: AbortController | null = null;

  constructor(config: Partial<RetryConfig> = {}) {
    this.config = { ...DEFAULT_RETRY_CONFIG, ...config };
  }

  async execute<T>(fn: (signal: AbortSignal) => Promise<T>, options: RequestOptions<T> = {}): Promise<T> {
    this.abortController = new AbortController();

    if (options.signal) {
      options.signal.addEventListener('abort', () => {
        this.abortController?.abort();
      });
    }

    const combinedSignal = this.abortController.signal;

    const wrappedFn = async (): Promise<T> => {
      return fn(combinedSignal);
    };

    return withRetry(wrappedFn, options.retryConfig, options.onRetry);
  }

  abort(): void {
    this.abortController?.abort();
  }
}

export function createRetryableRequest(config?: Partial<RetryConfig>): RetryableRequest {
  return new RetryableRequest(config);
}

export interface BackgroundSyncJob<T> {
  id: string;
  name: string;
  payload: T;
  priority: 'low' | 'normal' | 'high';
  maxRetries: number;
  retryCount: number;
  createdAt: number;
  scheduledAt: number;
  lastAttemptAt?: number;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  result?: unknown;
  error?: string;
}

export class BackgroundSyncQueue {
  private jobs: Map<string, BackgroundSyncJob<unknown>> = new Map();
  private processing = false;
  private concurrency: number;
  private processors: Map<string, (job: BackgroundSyncJob<unknown>) => Promise<void>> = new Map();
  private listeners: Set<(jobs: BackgroundSyncJob<unknown>[]) => void> = new Set();

  constructor(concurrency = 2) {
    this.concurrency = concurrency;
  }

  registerProcessor<T>(name: string, processor: (job: BackgroundSyncJob<T>) => Promise<void>): void {
    this.processors.set(name, processor as (job: BackgroundSyncJob<unknown>) => Promise<void>);
  }

  enqueue<T>(job: Omit<BackgroundSyncJob<T>, 'id' | 'createdAt' | 'retryCount' | 'status' | 'lastAttemptAt'>): string {
    const id = crypto.randomUUID();
    const now = Date.now();
    const fullJob: BackgroundSyncJob<T> = {
      ...job,
      id,
      createdAt: now,
      retryCount: 0,
      status: 'pending',
      scheduledAt: job.scheduledAt || now,
    } as BackgroundSyncJob<T>;

    this.jobs.set(id, fullJob as BackgroundSyncJob<unknown>);
    this.emit();
    this.processQueue();
    return id;
  }

  cancelJob(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status === 'completed' || job.status === 'running') {
      return false;
    }
    job.status = 'cancelled';
    this.emit();
    return true;
  }

  getJob(id: string): BackgroundSyncJob<unknown> | undefined {
    return this.jobs.get(id);
  }

  getJobs(): BackgroundSyncJob<unknown>[] {
    return Array.from(this.jobs.values()).sort((a, b) => {
      const priorityOrder = { high: 0, normal: 1, low: 2 };
      const priorityDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (priorityDiff !== 0) return priorityDiff;
      return a.scheduledAt - b.scheduledAt;
    });
  }

  getPendingJobs(): BackgroundSyncJob<unknown>[] {
    return this.getJobs().filter(j => j.status === 'pending' && j.scheduledAt <= Date.now());
  }

  async retryJob(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'failed') {
      return false;
    }
    job.status = 'pending';
    job.retryCount = 0;
    job.error = undefined;
    job.scheduledAt = Date.now();
    this.emit();
    this.processQueue();
    return true;
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      while (true) {
        const runningCount = Array.from(this.jobs.values()).filter(j => j.status === 'running').length;
        if (runningCount >= this.concurrency) break;

        const job = this.getPendingJobs()[0];
        if (!job) break;

        const processor = this.processors.get(job.name);
        if (!processor) {
          job.status = 'failed';
          job.error = `No processor registered for job: ${job.name}`;
          this.emit();
          continue;
        }

        job.status = 'running';
        job.lastAttemptAt = Date.now();
        this.emit();

        try {
          await processor(job);
          job.status = 'completed';
          job.result = 'success';
        } catch (error) {
          job.retryCount++;
          job.error = error instanceof Error ? error.message : String(error);

          if (job.retryCount >= job.maxRetries) {
            job.status = 'failed';
          } else {
            job.status = 'pending';
            job.scheduledAt = Date.now() + Math.min(1000 * Math.pow(2, job.retryCount), 60000);
          }
        }

        this.emit();
      }
    } finally {
      this.processing = false;
    }
  }

  subscribe(listener: (jobs: BackgroundSyncJob<unknown>[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const jobs = this.getJobs();
    for (const listener of this.listeners) {
      listener(jobs);
    }
  }

  clearCompleted(): void {
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === 'completed' || job.status === 'cancelled') {
        this.jobs.delete(id);
      }
    }
    this.emit();
  }
}

export function createBackgroundSyncQueue(concurrency?: number): BackgroundSyncQueue {
  return new BackgroundSyncQueue(concurrency);
}