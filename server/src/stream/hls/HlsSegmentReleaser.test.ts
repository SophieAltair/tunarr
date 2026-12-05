import { describe, expect, test } from 'vitest';
import type { ReleasableSegment } from './HlsSegmentReleaser.ts';
import { HlsSegmentReleaser } from './HlsSegmentReleaser.ts';

function segments(count: number, duration = 4, from = 0): ReleasableSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `data${String(from + i).padStart(6, '0')}.ts`,
    duration,
  }));
}

function makeReleaser(aheadSeconds = 12) {
  let now = 1_000_000;
  const releaser = new HlsSegmentReleaser(aheadSeconds, () => now);
  return {
    releaser,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

describe('HlsSegmentReleaser', () => {
  test('lists the allowance at once, then one segment per segment length', () => {
    const { releaser, advance } = makeReleaser();
    const produced = segments(20);

    expect(releaser.release(produced)).toBe('data000002.ts');
    advance(3.9);
    expect(releaser.release(produced)).toBe('data000002.ts');
    advance(0.1);
    expect(releaser.release(produced)).toBe('data000003.ts');
    advance(8);
    expect(releaser.release(produced)).toBe('data000005.ts');
  });

  test('releases a segment that waited between polls at the time it was due', () => {
    const { releaser, advance } = makeReleaser();
    const produced = segments(20);
    releaser.release(produced);

    // Nobody asked for 10 s, then the next poll catches up on everything due
    // meanwhile rather than restarting the clock.
    advance(10);
    expect(releaser.release(produced)).toBe('data000004.ts');
    advance(2);
    expect(releaser.release(produced)).toBe('data000005.ts');
  });

  test('keeps the listed edge moving at playback speed across a gap in production', () => {
    const { releaser, advance } = makeReleaser();
    // A program ends with a short segment and the next program's first
    // segment only appears 7 s later. The listed edge must not stall,
    // because the transcode is ahead of it.
    const produced = [...segments(10), { id: 'data000010.ts', duration: 1.5 }];
    releaser.release(produced);
    const listed: string[] = [];
    for (let t = 0; t < 44; t++) {
      advance(1);
      const withNext =
        t >= 30 ? [...produced, ...segments(5, 4, 11)] : produced;
      listed.push(releaser.release(withNext) ?? '');
    }

    // data000010.ts is due 29.5 s in, data000011.ts 4 s after it.
    expect(listed[28]).toBe('data000009.ts');
    expect(listed[29]).toBe('data000010.ts');
    expect(listed[31]).toBe('data000010.ts');
    expect(listed[32]).toBe('data000010.ts');
    expect(listed[33]).toBe('data000011.ts');
  });

  test('lists segments as soon as they appear when the transcode falls behind', () => {
    const { releaser, advance } = makeReleaser();
    releaser.release(segments(3));

    // Production stalls for 20 s: the credit refills, capped at the allowance.
    advance(20);
    expect(releaser.release(segments(3))).toBe('data000002.ts');
    expect(releaser.release(segments(6))).toBe('data000005.ts');
    expect(releaser.release(segments(7))).toBe('data000005.ts');
  });

  test('never holds back a segment longer than the allowance', () => {
    const { releaser } = makeReleaser(4);

    expect(releaser.release(segments(1, 10))).toBe('data000000.ts');
  });

  test('releases nothing from an empty playlist', () => {
    const { releaser } = makeReleaser();

    expect(releaser.release([])).toBeUndefined();
  });

  test('lists everything when its released edge leaves the playlist', () => {
    const { releaser } = makeReleaser();
    releaser.release(segments(10));

    expect(releaser.release(segments(10, 4, 50))).toBe('data000059.ts');
  });
});
