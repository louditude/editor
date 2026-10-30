// Song length rules (src/utils/songLength.js, game T-259): the longest audio track, the save's warnings.
// Run: node tests/song-length.js
import assert from "node:assert/strict";
import {
  formatSongLength,
  notesAfterEnd,
  roundSongSeconds,
  songLengthWarnings,
  songSecondsFromTracks,
} from "../src/utils/songLength.js";

// ---- length = the longest track, millisecond precision ----
assert.equal(songSecondsFromTracks([{ seconds: 224.513729 }, { seconds: 224.5137 }, { seconds: null }]), 224.514);
assert.equal(songSecondsFromTracks([{ seconds: null }]), null, "nothing measured");
assert.equal(songSecondsFromTracks([]), null);
assert.equal(roundSongSeconds(274.35), 274.35);

// ---- display ----
assert.equal(formatSongLength(224.514), "3:44.5");
assert.equal(formatSongLength(59.96), "1:00.0", "rounds into the next minute");
assert.equal(formatSongLength(5), "0:05.0");
assert.equal(formatSongLength(""), "unknown");
assert.equal(formatSongLength(0), "unknown");

// ---- notes after the end ----
const part = (name, times) => ({
  name,
  notes: [
    { time: 0, g: [], cursorOnly: true, duration: 1 },
    ...times.map((time) => ({ time, g: [{ time, duration: 0.5 }, { time, duration: 0.5 }] })),
  ],
});
assert.deepEqual(notesAfterEnd(part("Bass", [10, 220, 224.6, 230]), 224.514), { count: 4, first: 224.6 });
assert.deepEqual(notesAfterEnd(part("Bass", [10, 224.4]), 224.514), { count: 0, first: null }, "a tail past the end is fine");

// ---- warnings ----
const tracks = (lengths) => lengths.map(([name, seconds, error]) => ({ name, seconds, error }));

assert.deepEqual(
  songLengthWarnings({ seconds: 224.514, tracks: tracks([["Drums", 224.514], ["Bass", 224.514]]) }, [part("Bass", [10, 220])]),
  [],
  "stems of one recording, notes inside: nothing to say"
);

const late = songLengthWarnings({ seconds: 222.45, tracks: tracks([["Full song", 222.45]]) }, [part("BASS", [10, 223, 224])]);
assert.equal(late.length, 1);
assert.match(late[0], /Part "BASS": 4 note\(s\) from 3:43\.0 start after the audio ends \(3:42\.5\)/);

const mismatch = songLengthWarnings({ seconds: 274.35, tracks: tracks([["Full song", 274.35], ["Vocals", 224.514]]) }, []);
assert.equal(mismatch.length, 1);
assert.match(mismatch[0], /differ in length \(Full song 4:34\.4, Vocals 3:44\.5\)/);

const unreadable = songLengthWarnings({ seconds: 224.514, tracks: tracks([["Drums", 224.514], ["Other", null, "Unable to decode"]]) }, []);
assert.deepEqual(unreadable, ['Audio "Other" could not be read (Unable to decode).']);

const none = songLengthWarnings({ seconds: null, tracks: tracks([["Drums", null, "Unable to decode"]]) }, [part("Bass", [500])]);
assert.equal(none.length, 2, "no length: no note check");
assert.match(none[1], /could not be measured/);

console.log("song-length: all tests passed");
