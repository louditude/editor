# Music Editor glossary: Simplified Chinese (zh-Hans)

The game's `tools/localization/glossary.zh-Hans.md` and `Docs/Systems/Localization.md` win on shared terms. First pass 2026-11-11; native review pending. Nothing saved into a song is translated.

| English concept | Context |
|---|---|
| Part | Playable instrument part; not a recording/audio track. |
| Audio track / stem | A recording lane / isolated instrument audio; the generated names Drums, Bass, Vocals, Guitar, Piano and Other stay English. |
| Score / sheet | Written musical notation; never a numeric game result. |
| Sync point | Aligns a bar in the score with a moment in the recording. |
| Bar / beat | Musical measure / pulse, not the menu bar. |
| Preview | A clip to listen to (song list or audio check); not a text preview. |
| Click | Metronome sound in the transport volume control; not a mouse instruction. |
| Split | Separate a mix into isolated instrument tracks. |

Use the game's vocabulary for instruments, guitar techniques, tuning and effects. The editor's Play button is audio playback, while the game's Play a Song is instrument performance. In vue-i18n, Portuguese has two plural branches and Japanese/Chinese one; preserve named placeholders and literal escapes.
