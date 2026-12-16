/**
 * Benchmark "brokers" — Lot 4: Kafka vs RabbitMQ, through the adapters of the POC.
 * Single entry point, run with: npm run bench:brokers [-- --officiel] [-- --rapide]
 * Execution contract: bench/README.md. Protocol: bench/brokers/README.md.
 *
 * One broker at a time (docs/socle-commun.md §7): start it, run every measure, remove it,
 * then the other one.
 */
import { readFileSync } from 'node:fs';
import { environment, parseArgs, step, writeResult } from '@maison-epouvante/bench-kit';
import { assertDockerRunning, composeDown, composeUp } from './lib/docker.js';
import { summarise } from './lib/events.js';
import { TECHNOS, technosBlock } from './lib/technos.js';
import { measureThroughput } from './mesures/debit.js';
import { measureStartup } from './mesures/demarrage.js';
import { measureLatency } from './mesures/latence.js';
import { measureIdleMemory } from './mesures/repos.js';

const FIXTURE = new URL('../../fixtures/brokers.json', import.meta.url);

/** Volumes of the protocol (docs/lots/lot-4-brokers.md), reduced by --rapide. */
const VOLUMES = {
  normal: { latencyMessages: 1000, latencyRate: 100, throughputMessages: 100_000 },
  quick: { latencyMessages: 200, latencyRate: 100, throughputMessages: 10_000 },
};

/** Measure groups in running order; each fills one or more measures of the fixture. */
const GROUPS = [
  { label: 'mémoire au repos', run: measureIdleMemory },
  {
    label: 'latence',
    run: (techno, args, volumes) =>
      measureLatency(techno, {
        ...args,
        messages: volumes.latencyMessages,
        rate: volumes.latencyRate,
      }),
  },
  {
    label: 'débit, mémoire et CPU en charge',
    run: (techno, args, volumes) =>
      measureThroughput(techno, { ...args, messages: volumes.throughputMessages }),
  },
  // Last: it restarts the broker, which would reset the idle memory above.
  { label: 'démarrage', run: measureStartup },
];

async function main() {
  const args = parseArgs();
  const volumes = args.quick ? VOLUMES.quick : VOLUMES.normal;
  const startedAt = Date.now();
  const definitions = JSON.parse(readFileSync(FIXTURE, 'utf8')).mesures.map(
    ({ valeurs: _valeurs, ...definition }) => definition,
  );
  const samples = {}; // measure id → techno id → number[]
  const errors = [];

  step('Vérification de Docker');
  await assertDockerRunning();
  try {
    step('Nettoyage des conteneurs des lancements précédents');
    await composeDown();
    for (const techno of TECHNOS) {
      // A failing measure, or even a broker that does not start, does not stop the run:
      // it is reported in `erreurs` and the other broker is still measured.
      const attempt = async (label, fn) => {
        step(`${techno.nom} : ${label}`);
        try {
          return { ok: true, value: await fn() };
        } catch (error) {
          errors.push({ etape: `${techno.nom} : ${label}`, message: error.message });
          return { ok: false };
        }
      };
      const started = await attempt('démarrage du conteneur', () => composeUp(techno.service));
      for (const group of started.ok ? GROUPS : []) {
        const { ok, value } = await attempt(group.label, () => group.run(techno, args, volumes));
        if (!ok) continue;
        for (const [id, list] of Object.entries(value)) (samples[id] ??= {})[techno.id] = list;
      }
      step(`${techno.nom} : arrêt du conteneur`);
      await composeDown();
    }
  } finally {
    await composeDown().catch(() => {});
  }

  step('Écriture du résultat');
  await writeResult(
    {
      version: 1,
      comparatif: 'brokers',
      date: new Date().toISOString(),
      duree_s: Math.round((Date.now() - startedAt) / 1000),
      environnement: environment(),
      technos: technosBlock(),
      mesures: definitions.map((definition) => toMeasure(definition, samples, args)),
      scenarios: [],
      erreurs: errors,
    },
    { official: args.official },
  );
}

function toMeasure(definition, samples, { repetitions }) {
  const valeurs = Object.fromEntries(
    TECHNOS.map(({ id }) => {
      const list = samples[definition.id]?.[id];
      return [id, list?.length ? summarise(list) : null];
    }),
  );
  const missing = Object.values(valeurs).includes(null);
  return {
    ...definition,
    repetitions,
    valeurs,
    ...(missing && { note: 'Mesure impossible pendant ce lancement : voir « erreurs ».' }),
  };
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
