/**
 * Drives the brokers through Docker: the benchmark runs on the host and only talks to the
 * containers of infra/brokers/compose.yml (see bench/README.md, rule 2).
 */
import { execFile } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const COMPOSE_FILE = path.join(REPO_ROOT, 'infra/brokers/compose.yml');

const BYTES_PER_MO = 1_000_000;
const UNIT_BYTES = {
  B: 1,
  kB: 1e3,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
};

async function docker(args, { timeout = 180_000 } = {}) {
  const { stdout } = await run('docker', args, { timeout, maxBuffer: 10 * 1024 * 1024 });
  return stdout.trim();
}

/** Fails with a readable message when Docker is not running, the most common set-up error. */
export async function assertDockerRunning() {
  try {
    await docker(['info', '--format', '{{.ServerVersion}}'], { timeout: 30_000 });
  } catch {
    throw new Error(
      'Docker is not responding: start Docker Desktop, then run the benchmark again.',
    );
  }
}

/** Starts one broker of the compose file and waits for its healthcheck. */
export function composeUp(service) {
  return docker(['compose', '-f', COMPOSE_FILE, 'up', '-d', '--wait', service]);
}

/** Removes every container of the compose file: no volume, so nothing survives a run. */
export function composeDown() {
  return docker(['compose', '-f', COMPOSE_FILE, 'down', '--remove-orphans']);
}

export const stopContainer = (name) => docker(['stop', name]);
export const startContainer = (name) => docker(['start', name]);
export const killContainer = (name) => docker(['kill', name]);

/**
 * One `docker stats` sample of a container.
 * @param {string} name Container name.
 * @returns {Promise<{ memoryMo: number, cpuPercent: number }>}
 */
export async function containerStats(name) {
  const line = await docker(['stats', '--no-stream', '--format', '{{json .}}', name]);
  return parseStats(JSON.parse(line));
}

/**
 * CPU time used by a container since it started, from its cgroup counters (cgroup v2).
 * Two readings give the exact average over any period, however short: a `docker stats`
 * sample takes about 2 s and would cover idle time around a short run.
 * @param {string} name Container name.
 * @returns {Promise<number>} Microseconds of CPU time.
 */
export async function cpuUsageMicros(name) {
  const stat = await docker(['exec', name, 'cat', '/sys/fs/cgroup/cpu.stat']);
  const match = /^usage_usec (\d+)$/m.exec(stat);
  if (!match) throw new Error(`No usage_usec in the cgroup of ${name} (cgroup v1?)`);
  return Number(match[1]);
}

/**
 * Converts a `docker stats` JSON line. CPU is in % of one core (up to 200 % with
 * `cpus: "2"`); memory is converted to Mo (10^6 bytes), the unit of the contract.
 * @param {{ MemUsage: string, CPUPerc: string }} stats
 */
export function parseStats({ MemUsage, CPUPerc }) {
  return {
    memoryMo: round(parseSize(MemUsage.split('/')[0]) / BYTES_PER_MO),
    cpuPercent: round(Number.parseFloat(CPUPerc)),
  };
}

/** "512.3MiB" → bytes. */
export function parseSize(text) {
  const match = /^\s*([\d.]+)\s*([a-zA-Z]+)\s*$/.exec(text);
  const factor = match && UNIT_BYTES[match[2]];
  if (!factor) throw new Error(`Unreadable size from docker stats: "${text}"`);
  return Number(match[1]) * factor;
}

/** Resolves once a TCP port accepts connections (the broker process is listening). */
export async function waitForPort(port, { host = 'localhost', timeoutMs = 120_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isListening(host, port)) return;
    await sleep(100);
  }
  throw new Error(`Port ${port} still closed after ${timeoutMs / 1000} s`);
}

function isListening(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(500);
    const done = (listening) => {
      socket.destroy();
      resolve(listening);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const round = (value) => Math.round(value * 10) / 10;
