/**
 * Helpers to run a measurement several times and to wait for messages.
 */

/**
 * Runs `once` warm-up + repetition times and keeps the samples of the counted runs only.
 * Unlike bench-kit's measure(), one run may yield several named values (p50 and p95, for
 * instance), each summarised separately afterwards.
 * @param {(index: number) => Promise<Record<string, number>>} once
 * @param {{ repetitions: number, warmup: number }} options
 * @returns {Promise<Record<string, number[]>>}
 */
export async function repeat(once, { repetitions, warmup }) {
  const samples = {};
  for (let index = 0; index < warmup + repetitions; index += 1) {
    const values = await once(index);
    if (index < warmup) continue;
    for (const [id, value] of Object.entries(values)) (samples[id] ??= []).push(value);
  }
  return samples;
}

/**
 * Counts received messages per run and resolves `until(run, count)` once enough arrived.
 * A run that stalls rejects after `timeoutMs` instead of blocking the whole benchmark.
 */
export function receptionTracker({ timeoutMs = 120_000 } = {}) {
  const counts = new Map();
  const waiters = new Map();

  return {
    /** Records one message of `run`; returns how many arrived so far. */
    record(run) {
      const count = (counts.get(run) ?? 0) + 1;
      counts.set(run, count);
      const waiter = waiters.get(run);
      if (waiter && count >= waiter.expected) {
        waiters.delete(run);
        waiter.resolve();
      }
      return count;
    },
    until(run, expected) {
      if ((counts.get(run) ?? 0) >= expected) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(run);
          reject(
            new Error(
              `${counts.get(run) ?? 0}/${expected} messages received after ${timeoutMs / 1000} s`,
            ),
          );
        }, timeoutMs);
        waiters.set(run, {
          expected,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        });
      });
    },
  };
}

/** Rejects if `promise` takes longer than `ms`. */
export function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: no answer after ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
