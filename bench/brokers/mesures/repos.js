/**
 * Measures `memoire_repos`: the broker's memory once started and idle.
 */
import { containerStats, sleep } from '../lib/docker.js';
import { repeat } from '../lib/runs.js';

/** Time left to a freshly started broker to finish its start-up work before sampling. */
const SETTLE_MS = 10_000;

/**
 * @param {{ container: string }} techno
 * @param {{ repetitions: number, warmup: number }} options
 * @returns {Promise<{ memoire_repos: number[] }>}
 */
export async function measureIdleMemory(techno, options) {
  await sleep(SETTLE_MS);
  return repeat(async () => {
    const { memoryMo } = await containerStats(techno.container);
    await sleep(1000);
    return { memoire_repos: memoryMo };
  }, options);
}
