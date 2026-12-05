# HLS boundary signaling and probe failures

Each new clip process restarts MPEG-TS continuity counters. The playlist marks
that boundary with `#EXT-X-DISCONTINUITY`; the segment packets also need the
restart flag that the output formats already intended to request. With `-f hls`,
`-mpegts_flags +initial_discontinuity` on the outer output does not reach the
nested MPEG-TS muxer. `HlsOutputFormat` and `HlsDirectOutputFormat` instead pass
`-hls_segment_options mpegts_flags=+initial_discontinuity` on subsequent
transcodes. The first-transcode condition and playlist markers are unchanged.

This does not change timestamp placement. HLS Direct V2 receives the signaling
correction but retains its existing timestamp handling. Plain MPEG-TS
output already passes the option to its owning muxer and is unchanged.

In a captured native HLS join, clearing only the transport discontinuity bits
brought back FFmpeg's corrupt-packet warning; leaving them set removed it.
Decoded audio/video hashes matched. That proves the signaling effect, not that
a particular client's intermittent freeze is resolved. Bounded Kodi playback
was healthy both before and after the correction, so it is compatibility
evidence rather than a reproduction of the reported TiviMate failure.

## Failed segment inspection

`GetSegmentStreamEndsTask` rejects a nonzero or signal-terminated `ffprobe`
exit even when stdout contains parseable packet lines. A failed probe can leave
partial output; that output must not be accepted as a successful end-time
measurement. The caller logs the failure and falls back to a zero offset.

## Program boundary offsets

Each program's transcode starts at the PTS where the previous segment ended.
`GetSegmentStreamEndsTask` reports audio and video ends separately, because
audio often runs a few milliseconds past the last video frame.
`nextProgramPtsOffset` sets the offset to the previous audio end plus the audio
encoder's lead. The encoder writes its first samples that far before the
offset, so the next program's audio starts where the previous audio ended.
The offset never starts video before the previous video ended.

`MeasureAudioEncoderLeadTask` measures the lead once per `hls` session with a
short ffmpeg probe, started when the session starts. A failed probe, or copied
audio, uses a lead of zero.

## Listing segments at playback speed

An `hls` session runs one ffmpeg per program and keeps 30 to 60 seconds of
output ahead of the clock (`HlsSession.runLoop`). Within a program a segment
appears every `hlsTime` seconds, but at a boundary the old program's last
segments arrive together when its ffmpeg flushes, and then nothing appears
while the next ffmpeg starts and fills its first segment at realtime speed.
Loudnorm adds its 3 s lookahead to that wait. Captures showed 6.3 to 7.4 s
without a new segment at each video start and 8 to 10 s at a card start.

Players join three segments behind the newest listed segment. When every
produced segment is listed at once, a player's position depends on where the
transcode was when it joined, and the transcode lead that the run loop keeps
never reaches it. The concat wrapper that HDHomeRun clients such as Plex read
is one of those players.

`HlsSegmentReleaser` lists segments from a credit that refills at one second
of content per second, capped at three segments. A new session lists its
first three segments as soon as they exist, so startup is unchanged. After
that the listed edge advances at playback speed, and the transcode lead
absorbs the gaps between programs. When the transcode falls behind, the
credit is unspent and segments are listed as soon as they appear, as before.
The releaser only decides how far the served playlist reaches. Segment files,
numbering, discontinuities and pruning are unchanged.
