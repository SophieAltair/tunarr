export type ReleasableSegment = {
  // The segment's URI line, unique within a session.
  id: string;
  // EXTINF duration, in seconds.
  duration: number;
};

/**
 * Lists the segments of a live HLS playlist no faster than they play.
 *
 * An `hls` session runs one ffmpeg per program and keeps 30 to 60 seconds of
 * output ahead of the clock. Its segments still appear unevenly: a program's
 * last segments arrive together when its ffmpeg flushes, then nothing appears
 * while the next program's ffmpeg starts and fills its first segment at
 * realtime speed (loudnorm alone holds back 3 seconds). Players sit a few
 * segments behind the newest listed segment, so listing segments as soon as
 * they exist makes every program start drain their buffer.
 *
 * This releases segments from a credit that refills at one second of content
 * per second and holds at most `aheadSeconds`. A new session lists its first
 * `aheadSeconds` of content as soon as it exists, so playback starts as
 * quickly as before. After that the listed edge moves at playback speed and
 * the transcode lead absorbs the gaps between programs. When the transcode
 * falls behind, segments are listed as soon as they appear, as before.
 */
export class HlsSegmentReleaser {
  #credit: number;
  // When #credit was last brought up to date.
  #creditAt: number | undefined;
  #lastReleased: string | undefined;
  #firstSeen = new Map<string, number>();

  constructor(
    private aheadSeconds: number,
    private now: () => number = () => Date.now(),
  ) {
    this.#credit = aheadSeconds;
  }

  /**
   * Takes every segment currently in the playlist, oldest first, and returns
   * the id of the newest segment that may be listed, or undefined when none
   * may be listed yet.
   */
  release(segments: readonly ReleasableSegment[]): string | undefined {
    const now = this.now();
    const lastIdx =
      this.#lastReleased === undefined
        ? -1
        : segments.findIndex((s) => s.id === this.#lastReleased);
    if (this.#lastReleased !== undefined && lastIdx === -1) {
      // The released edge is no longer in the playlist, which only happens if
      // the playlist was replaced. Nothing to pace against, so list it all.
      this.reset();
      return segments.at(-1)?.id;
    }

    const pending = segments.slice(lastIdx + 1);
    for (const segment of pending) {
      if (!this.#firstSeen.has(segment.id)) {
        this.#firstSeen.set(segment.id, now);
      }
    }

    // Replay the credit from the last release up to now, so a segment that
    // waited between polls is released at the moment it became due.
    for (const segment of pending) {
      const seenAt = this.#firstSeen.get(segment.id) ?? now;
      const from = Math.max(seenAt, this.#creditAt ?? seenAt);
      const creditThen = Math.min(
        this.aheadSeconds,
        this.#credit + (from - (this.#creditAt ?? from)) / 1000,
      );
      // A segment longer than the whole allowance would never be released.
      const cost = Math.min(segment.duration, this.aheadSeconds);
      const dueAt = from + Math.max(0, cost - creditThen) * 1000;
      if (dueAt > now) {
        break;
      }

      this.#credit = Math.max(creditThen, cost) - cost;
      this.#creditAt = dueAt;
      this.#lastReleased = segment.id;
      this.#firstSeen.delete(segment.id);
    }

    return this.#lastReleased;
  }

  private reset() {
    this.#credit = this.aheadSeconds;
    this.#creditAt = undefined;
    this.#lastReleased = undefined;
    this.#firstSeen.clear();
  }
}
