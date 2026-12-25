# MIDI Import

An official import plugin for the [Louditude Song Editor](https://github.com/louditude/editor). Opens Standard MIDI Files (`.mid`, `.midi`) as songs with piano, guitar, bass or drum parts.

Works in the desktop editor and in the browser editor. Your file stays on your computer: the importer has no internet access.

## Install

1. Copy the address of this page.
2. In the Song Editor, open **Import**, then **Add importer**, and paste the address.
3. Check the name and what the importer may do, and press **Install**.

Or download `louditude.midi-import.ltimporter` from [Releases](../../releases) and drop it on the same window.

## What it does

- Reads all named tracks from a MIDI file and shows them in a table
- Detects the likely type of each track (piano, guitar, bass, drums) from channel, name and program
- Piano and drum parts use MIDI keys directly
- Guitar and bass parts get automatic string/fret assignment with tuning detection
- Renders a simple synth recording, or takes your own audio file
- Tempo map, time signatures and bar lines come from the MIDI file

## Good to know

- MIDI files carry notes, not audio. The synth recording is a placeholder; for a real performance, drop your audio file in the import dialog.
- Guitar/bass string assignment works best with standard or drop tunings. Unusual tunings may need manual editing after import.
- Use songs that you have the right to use.

## Licence

[MIT](LICENSE)
