/**
 * The two brokers compared, in display order (left, right), as the contract expects them.
 */
import { readFileSync } from 'node:fs';
import { COMPOSE_FILE } from './docker.js';

export const TECHNOS = [
  {
    id: 'kafka',
    nom: 'Kafka',
    service: 'kafka',
    container: 'brokers-kafka',
    port: 9092,
    image: 'apache/kafka',
  },
  {
    id: 'rabbitmq',
    nom: 'RabbitMQ',
    service: 'rabbitmq',
    container: 'brokers-rabbitmq',
    port: 5672,
    image: 'rabbitmq',
  },
];

/**
 * The `technos` block of the result. Versions come from the pinned images of the compose
 * file, so the result always names what was actually measured.
 * @param {string} [composeText] Content of infra/brokers/compose.yml (tests).
 */
export function technosBlock(composeText = readFileSync(COMPOSE_FILE, 'utf8')) {
  return TECHNOS.map(({ id, nom, image }) => ({
    id,
    nom,
    version: imageVersion(composeText, image),
  }));
}

/** "image: rabbitmq:4.4.1-management" → "4.4.1". */
export function imageVersion(composeText, image) {
  const escaped = image.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const match = new RegExp(
    `image:\\s*['"]?${escaped}:(\\d[\\w.]*?)(?:-[\\w.-]+)?['"]?\\s*$`,
    'm',
  ).exec(composeText);
  if (!match) throw new Error(`No pinned version for image "${image}" in ${COMPOSE_FILE}`);
  return match[1];
}
