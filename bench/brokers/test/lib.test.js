import { describe, expect, it } from 'vitest';
import { parseSize, parseStats } from '../lib/docker.js';
import { makeEvent, summarise } from '../lib/events.js';
import { receptionTracker, repeat } from '../lib/runs.js';
import { imageVersion, technosBlock } from '../lib/technos.js';

describe('docker stats parsing', () => {
  it('converts memory to Mo and keeps CPU in % of one core', () => {
    expect(parseStats({ MemUsage: '512MiB / 2GiB', CPUPerc: '143.27%' })).toEqual({
      memoryMo: 536.9,
      cpuPercent: 143.3,
    });
  });

  it('reads every unit docker prints', () => {
    expect(parseSize('1.5GiB')).toBe(1.5 * 1024 ** 3);
    expect(parseSize('800kB')).toBe(800_000);
    expect(parseSize('12B')).toBe(12);
  });

  it('refuses an unreadable size instead of returning a wrong figure', () => {
    expect(() => parseSize('--')).toThrow(/Unreadable/);
  });
});

describe('techno versions', () => {
  it('reads the pinned versions of the real compose file', () => {
    const versions = technosBlock().map(({ id, version }) => [id, version]);
    expect(versions).toEqual([
      ['kafka', expect.stringMatching(/^\d+\.\d+\.\d+$/)],
      ['rabbitmq', expect.stringMatching(/^\d+\.\d+\.\d+$/)],
    ]);
  });

  it('drops the image variant and ignores other images', () => {
    const compose = "image: 'rabbitmq:4.4.1-management'\nimage: apache/kafka:4.4.0\n";
    expect(imageVersion(compose, 'rabbitmq')).toBe('4.4.1');
    expect(imageVersion(compose, 'apache/kafka')).toBe('4.4.0');
    expect(() => imageVersion(compose, 'postgres')).toThrow(/No pinned version/);
  });
});

describe('events', () => {
  it('follows the shared event format, with seq and run added', () => {
    const event = makeEvent(7, { run: 'run-1' });
    expect(event).toMatchObject({ type: 'offer.created', seq: 7, run: 'run-1', membreId: 'm-008' });
    expect(Date.parse(event.envoyeA)).not.toBeNaN();
    expect(event.payload).toMatchObject({ offerId: 'o-7', type: 'don' });
  });
});

describe('summaries and repetitions', () => {
  it('summarises samples as the contract expects', () => {
    expect(summarise([3, 1, 2.04])).toEqual({ mediane: 2, min: 1, max: 3 });
  });

  it('discards the warm-up runs and keeps every named value', async () => {
    let call = 0;
    const samples = await repeat(async () => ({ a: (call += 1), b: call * 10 }), {
      repetitions: 2,
      warmup: 1,
    });
    expect(samples).toEqual({ a: [2, 3], b: [20, 30] });
  });
});

describe('receptionTracker', () => {
  it('resolves once every message of a run has arrived', async () => {
    const tracker = receptionTracker();
    const done = tracker.until('run-0', 2);
    tracker.record('run-1');
    tracker.record('run-0');
    tracker.record('run-0');
    await expect(done).resolves.toBeUndefined();
  });

  it('rejects a stalled run with what arrived', async () => {
    const tracker = receptionTracker({ timeoutMs: 20 });
    tracker.record('run-0');
    await expect(tracker.until('run-0', 3)).rejects.toThrow('1/3 messages received');
  });
});
