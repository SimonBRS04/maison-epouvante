/**
 * Measures `latence_p50` and `latence_p95`: messages published at a steady rate, latency
 * read on reception from the event's `envoyeA`.
 */
import { percentile } from '@maison-epouvante/bench-kit';
import { createPublisher, createSubscriber } from '@maison-epouvante/messaging';
import { sleep } from '../lib/docker.js';
import { freshName, makeEvent } from '../lib/events.js';
import { receptionTracker, repeat } from '../lib/runs.js';

/**
 * @param {{ id: string }} techno
 * @param {{ messages: number, rate: number, repetitions: number, warmup: number }} options
 * @returns {Promise<{ latence_p50: number[], latence_p95: number[] }>}
 */
export async function measureLatency(techno, { messages, rate, repetitions, warmup }) {
  const topic = freshName('latence');
  const latencies = new Map();
  const tracker = receptionTracker();

  // No simulated processing here: it would measure the consumer's queue, not the broker.
  const subscriber = await createSubscriber({ broker: techno.id, group: topic });
  const publisher = await createPublisher({ broker: techno.id });
  try {
    await subscriber.subscribe(topic, async (event) => {
      latencies.get(event.run)?.push(Date.now() - Date.parse(event.envoyeA));
      tracker.record(event.run);
    });

    return await repeat(
      async (index) => {
        const run = `run-${index}`;
        latencies.set(run, []);
        await publishAtRate(publisher, topic, { run, messages, rate });
        await tracker.until(run, messages);
        const values = latencies.get(run);
        return { latence_p50: percentile(values, 50), latence_p95: percentile(values, 95) };
      },
      { repetitions, warmup },
    );
  } finally {
    await Promise.allSettled([subscriber.close(), publisher.close()]);
  }
}

/**
 * Publishes on a fixed schedule (message i at start + i / rate) without waiting for each
 * acknowledgement, so a slow acknowledgement does not lower the rate.
 */
async function publishAtRate(publisher, topic, { run, messages, rate }) {
  const interval = 1000 / rate;
  const start = Date.now();
  const sends = [];
  for (let seq = 0; seq < messages; seq += 1) {
    const delay = start + seq * interval - Date.now();
    if (delay > 0) await sleep(delay);
    const event = makeEvent(seq, { run });
    sends.push(publisher.publish(topic, event, { key: event.membreId }));
  }
  await Promise.all(sends);
}
