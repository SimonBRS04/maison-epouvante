/**
 * Measures `debit_envoi` and `debit_bout_en_bout` on the same messages, and samples the
 * broker container for `memoire_charge` and `cpu_charge`.
 */
import { createPublisher, createSubscriber } from '@maison-epouvante/messaging';
import { containerStats, cpuUsageMicros } from '../lib/docker.js';
import { freshName, makeEvent, round } from '../lib/events.js';
import { receptionTracker, repeat } from '../lib/runs.js';

/** Publishes in flight at most: enough for the clients to batch, bounded for memory. */
const IN_FLIGHT = 1000;

/**
 * @param {{ id: string, container: string }} techno
 * @param {{ messages: number, repetitions: number, warmup: number }} options
 * @returns {Promise<Record<'debit_envoi'|'debit_bout_en_bout'|'memoire_charge'|'cpu_charge', number[]>>}
 */
export async function measureThroughput(techno, { messages, repetitions, warmup }) {
  const topic = freshName('debit');
  const tracker = receptionTracker({ timeoutMs: 600_000 });

  // One consumer, handling one message at a time: the setting of the POC for both brokers.
  const subscriber = await createSubscriber({ broker: techno.id, group: topic });
  const publisher = await createPublisher({ broker: techno.id });
  try {
    await subscriber.subscribe(topic, async (event) => {
      tracker.record(event.run);
    });

    return await repeat(
      async (index) => {
        const run = `run-${index}`;
        const sampler = sampleMemory(techno.container);
        const cpuBefore = await cpuUsageMicros(techno.container);
        const start = performance.now();
        await publishAll(publisher, topic, { run, messages });
        const sent = performance.now();
        await tracker.until(run, messages);
        const consumed = performance.now();
        const cpuAfter = await cpuUsageMicros(techno.container);
        const memory = await sampler.stop();

        return {
          debit_envoi: round((messages / (sent - start)) * 1000),
          debit_bout_en_bout: round((messages / (consumed - start)) * 1000),
          // Peak memory: the figure that decides the container's size.
          memoire_charge: Math.max(...memory),
          // Average CPU over the whole run, in % of one core (µs of CPU per µs elapsed).
          cpu_charge: round(((cpuAfter - cpuBefore) / ((consumed - start) * 1000)) * 100),
        };
      },
      { repetitions, warmup },
    );
  } finally {
    await Promise.allSettled([subscriber.close(), publisher.close()]);
  }
}

/** Publishes as fast as the client accepts, with at most IN_FLIGHT unacknowledged sends. */
async function publishAll(publisher, topic, { run, messages }) {
  let inFlight = 0;
  let wake = () => {};
  let failure;
  for (let seq = 0; seq < messages && !failure; seq += 1) {
    while (inFlight >= IN_FLIGHT) await new Promise((resolve) => (wake = resolve));
    const event = makeEvent(seq, { run });
    inFlight += 1;
    publisher
      .publish(topic, event, { key: event.membreId })
      .catch((error) => (failure ??= error))
      .finally(() => {
        inFlight -= 1;
        wake();
      });
  }
  while (inFlight > 0) await new Promise((resolve) => (wake = resolve));
  if (failure) throw failure;
}

/**
 * Takes memory samples back to back until stopped (one docker stats sample lasts about
 * 1 to 2 s). stop() waits for the sample in progress, so even a short run gets one.
 */
function sampleMemory(container) {
  const samples = [];
  let running = true;
  const loop = (async () => {
    do samples.push((await containerStats(container)).memoryMo);
    while (running);
  })();
  return {
    async stop() {
      running = false;
      await loop;
      return samples;
    },
  };
}
