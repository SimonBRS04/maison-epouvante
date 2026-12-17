/**
 * Benchmark events and helpers shared by measures and scenarios.
 */
import { randomUUID } from 'node:crypto';
import { median } from '@maison-epouvante/bench-kit';

const CATEGORIES = ['figurines', 'blu-ray', 'bd', 'jeux', 'goodies', 'fanzine'];

/**
 * An `offer.created` event of the shared base (docs/socle-commun.md), plus `seq` for ordering.
 * `envoyeA` is set right before publishing: latency is computed from it on reception, on the
 * same machine, so both ends read the same clock.
 * @param {number} seq Sequence number within a run.
 * @param {{ membreId?: string, run?: string }} [options]
 */
export function makeEvent(
  seq,
  { membreId = `m-${String((seq % 100) + 1).padStart(3, '0')}`, run } = {},
) {
  return {
    id: randomUUID(),
    type: 'offer.created',
    envoyeA: new Date().toISOString(),
    membreId,
    seq,
    run,
    payload: {
      offerId: `o-${seq}`,
      titre: `Offre de test ${seq}`,
      type: seq % 2 === 0 ? 'echange' : 'don',
      categorie: CATEGORIES[seq % CATEGORIES.length],
    },
  };
}

/** A topic or group name never used before: no leftover message from an earlier run. */
export function freshName(prefix) {
  return `bench-${prefix}-${randomUUID().slice(0, 8)}`;
}

/**
 * Summarises samples in the contract format, like bench-kit's measure() does, for measures
 * that produce several values per run (p50 and p95 of the same messages, for instance).
 * @param {number[]} samples
 * @returns {{ mediane: number, min: number, max: number }}
 */
export function summarise(samples) {
  return {
    mediane: round(median(samples)),
    min: round(Math.min(...samples)),
    max: round(Math.max(...samples)),
  };
}

export const round = (value) => Math.round(value * 10) / 10;
