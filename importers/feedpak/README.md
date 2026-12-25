# FeedPak Import

An official importer for the Louditude Song Editor. It opens FeedPak song files (`.feedpak`): the recording with its stems, the guitar, bass, keys and drum parts, their sounds, the lyrics and the cover. The song opens as a normal project, ready to edit and save.

Works in the desktop editor and in the browser editor. Your file stays on your computer: the importer has no internet access.

## Install

1. Copy the address of this page.
2. In the Song Editor, open **Import**, then **Add importer**, and paste the address.
3. Check the name and what the importer may do, and press **Install**.

Or download `louditude.feedpak-import.ltimporter` from this page and drop it on the same window.

Updates come the same way: the editor shows **Update** next to the importer when there is a newer version here. It takes an update only when it is signed by the same author.

## Good to know

- FeedPak is an open format: a ZIP with a manifest, notes, lyrics and audio. The importer reads version 1 of it.
- **Many FeedPak** takes a whole folder and saves every song by itself. It needs a Song Editor newer than 1.0.2.
- When the package has both the full mix and the instruments on their own, the instruments come along. What they leave out of the mix comes as a track of its own, so nothing is missing.
- Use songs that you have the right to use.

## Licence

MIT, see `LICENSE`. Code by others inside the importer keeps its own licences: `third-party-notices.txt`.
