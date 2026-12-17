/**
 * Measures `demarrage`: from `docker start` to the first message the broker accepts.
 */
import { createPublisher } from '@maison-epouvante/messaging';
import { sleep, startContainer, stopContainer, waitForPort } from '../lib/docker.js';
import { freshName, makeEvent, round } from '../lib/events.js';
import { repeat, withTimeout } from '../lib/runs.js';

const ATTEMPT_TIMEOUT_MS = 15_000;
const READY_TIMEOUT_MS = 180_000;

// A refused attempt must fail fast so that the next one starts: the default reconnection
// policies would wait for the broker themselves and hide when it really became ready.
const FAST_FAILURE = {
  kafka: { retry: { retries: 0 } },
  rabbitmq: { recovery: { maxRetries: 0 } },
};

/**
 * Stops the broker cleanly, starts it again and publishes until a message is accepted.
 * An open port is not enough: Kafka and RabbitMQ listen before they accept messages.
 * @param {{ id: string, container: string, port: number }} techno
 * @param {{ repetitions: number, warmup: number }} options
 * @returns {Promise<{ demarrage: number[] }>}
 */
export function measureStartup(techno, options) {
  return repeat(async () => {
    await stopContainer(techno.container);
    const start = performance.now();
    await startContainer(techno.container);
    await waitForPort(techno.port, { timeoutMs: READY_TIMEOUT_MS });
    await firstAcceptedMessage(techno, start + READY_TIMEOUT_MS);
    return { demarrage: round((performance.now() - start) / 1000) };
  }, options);
}

async function firstAcceptedMessage(techno, deadline) {
  const topic = freshName('demarrage');
  let lastError;
  while (performance.now() < deadline) {
    const connecting = createPublisher({ broker: techno.id, ...FAST_FAILURE[techno.id] });
    try {
      const publisher = await withTimeout(connecting, ATTEMPT_TIMEOUT_MS, 'connection');
      await withTimeout(publisher.publish(topic, makeEvent(0)), ATTEMPT_TIMEOUT_MS, 'publish');
      return;
    } catch (error) {
      lastError = error;
      await sleep(100);
    } finally {
      // Also closes a connection that succeeded after its timeout: an open client would
      // keep the benchmark process alive at the end.
      connecting.then((publisher) => publisher.close()).catch(() => {});
    }
  }
  throw new Error(`Broker not ready after ${READY_TIMEOUT_MS / 1000} s: ${lastError?.message}`);
}
