import { Logger } from '../logger';
import { OpenAIError } from './llm/openaiProvider';

export interface RetryConfig {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  // Hook for tests so we don't actually sleep.
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_RETRY: RetryConfig = {
  maxAttempts: 4,
  baseDelayMs: 1000,
  maxDelayMs: 16000,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(err: unknown): boolean {
  if (err instanceof OpenAIError) return err.retryable;
  return false;
}

export async function callWithRetry<T>(
  fn: () => Promise<T>,
  log: Logger,
  label: string,
  cfg: RetryConfig = DEFAULT_RETRY,
): Promise<T> {
  const sleep = cfg.sleep ?? defaultSleep;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= cfg.maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err)) {
        log.error({ label, err: (err as Error).message }, `${label}.fatal`);
        throw err;
      }
      const base = Math.min(cfg.baseDelayMs * 2 ** (attempt - 1), cfg.maxDelayMs);
      const delay = base * (0.5 + Math.random() / 2);
      log.warn(
        { label, attempt, sleepMs: Math.round(delay), err: (err as Error).message },
        `${label}.retry`,
      );
      if (attempt === cfg.maxAttempts) break;
      await sleep(delay);
    }
  }
  throw lastErr;
}
