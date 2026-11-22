# Music Editor glossary: Italian (it)

Extends the game's Italian glossary (`tools/localization/glossary.it.md` in the game repo), which wins on any conflict:
address with "tu", buttons and menu items as short tu imperatives ("Salva", "Importa parte"), question titles may use
the infinitive ("Salvare come bozza?"), hints as tu imperatives, Title Case → sentence case, no gendered forms for the
user; quotes «…» (also for the source's “…” and "…"), apostrophe ’, ellipsis …; song = il brano (never "canzone"),
part = la parte. Song data (part, track, section, tuning and stem names: Lead, Drums, Vocals, Other, Intro, Chorus…),
note names in letters (A4, C, never La / Do), brands and formats (Louditude, Rocksmith, Songsterr, PSARC, .sngzip,
Guitar Pro, MusicXML, MP3, JSON, LUFS, FFmpeg, yt-dlp, YouTube, GPU, CPU) and key caps (Space, Shift, Delete, Esc, S)
stay as they are. Plurals: two forms `one | other` (0 takes other). First version: 2026-11-19 (agent's defaults, not
yet reviewed by a native speaker).

| English | Italian | Note |
|---|---|---|
| Part (playable part from the tabs) | Parte (pl. parti) | as in the game ("Parte {n}"); Arrangement = arrangiamento |
| Audio track / track | Traccia audio / traccia (pl. tracce) | stems and recordings alike; score file tracks are "tracce" too |
| Song (being edited) / project | Brano / progetto | "progetto" only in technical errors |
| Sync / sync point | Sincronia / punto di sincronia (pl. punti di sincronia) | matches the game's "Test di sincronia"; "to sync" = sincronizzare |
| Add sync (button, max ~12 chars) / Clear sync | Sincronizza / Azzera sincronia | quoted in the checklist's sync hint |
| Lane (row of the track view) | Corsia (pl. corsie) | "riga" is kept for lyrics lines |
| Waveform / playhead / marker | Forma d’onda / testina / indicatore | |
| Stems / split into stems | Stem (lo stem, pl. gli stem) / Separa in stem | stem names stay English (Drums, Bass, Vocals, Guitar, Piano, Other) |
| Split (the stem separation) / Split again | Separazione / Separa di nuovo | button "Split" = Separa; "Split by notes" = Separa per note |
| Split (a light or preset block) | Dividi | "Split by pitch" (piano hands) = Dividi per altezza |
| Stem engine / model | Motore degli stem / modello | "track splitter" = separatore di tracce |
| Split guitars by part | Separa le chitarre per parte | |
| Merge tracks | Unisci tracce; the merge = l’unione | |
| Full mix | Mix completo | |
| Checklist / step | Checklist (la checklist) / passo | "Steps left" = Passi mancanti |
| Stage lights / lights | Luci del palco / Luci | lane section LUCI |
| Light channels Primary / Secondary / Accent | Principale / Secondaria / Accento | agree with "luce" |
| Light block / cue | Blocco di luce / cambio di luce | |
| Light behaviours Steady / Pulse / On the beat / Follows a track / Off | Fissa / Pulsante / A tempo / Segue una traccia / Spenta | pulse speeds agree with "velocità": Molto lenta … Molto veloce |
| Fade in / Fade out / cut (no fade) | Fade in / Fade out / netto | |
| Sheet / score (notation) / score file | Spartito / file dello spartito | never "punteggio" (the game's score) |
| Notes file (Guitar Pro / MusicXML) | File delle note | tabs = tablature |
| Bar / bar grid | Battuta / griglia delle battute | as in the game |
| Beat | Movimento (pl. movimenti) | "Beats 1 and 3" = Movimenti 1 e 3; "Notes on the beat" = Note a tempo |
| Metronome / click (volume caption) | Metronomo / Click | |
| Play / pause (playback) / player | Riproduci / Pausa / lettore | the editor's Play is playback; the game's "Play a Song" = «Suona un brano» |
| Import / export | Importa, importazione / esporta, esportazione | dialog titles "Importa PSARC", "Importa da Songsterr" |
| Upload (choose a local file) / Download | Carica / Scarica | |
| Lyrics / lyrics track / line / syllable | Testo / traccia del testo / riga / sillaba | vocal audio = audio della voce |
| Time the lines (tap timing) | Cronometra le righe | |
| Score time / Audio time (lyrics) | Tempo dello spartito / Tempo dell’audio | |
| Loudness / loudness curve | Loudness (la loudness) / curva di loudness | avg = media; LUFS stays |
| Offset / shift | Offset / spostamento, sposta | |
| Timestamp (preset switch time) | Momento | "Activation timestamps" = Momenti di attivazione |
| Preset / tone / factory preset | Preset (il preset, pl. i preset) / preset di fabbrica | Rocksmith "tones" = preset; "Custom" = Personalizzato |
| Preset lane switch | Cambio di preset | |
| Bypass | Bypass | |
| Synth | Synth (il synth) | |
| Song info / artist / credits | Info brano / Artista / Crediti | the dialog's name, quoted in hints as "Info brano" |
| Cover / preview (clip in the song list) | Copertina / anteprima (anteprima audio) | listening in a dialog = ascolto, "Listen" = Ascolta |
| Backing track (clip kind) / Playthrough | Base / Playthrough | |
| Tuning / Custom / String {n} / Capo | Accordatura / Personalizzata / Corda {n} / Capotasto | |
| A4 of the recording / standard pitch | A4 della registrazione / intonazione standard | cents = cent |
| Hands (keys): right / left / both / swap | Mano destra / sinistra / entrambe le mani / Scambia le mani | middle C = C centrale |
| Guitar techniques (piano part dialog) | Bending, Armonici, Palm mute, Tremolo picking, Slide, Vibrato, Hammer-on / pull-off, Tapping, Slap / pop, Let ring, Note stoppate | from the game's glossary; grace note = acciaccatura |
| Keys families | Pianoforti, Piani elettrici, Organi, Archi e coro, Pad, Ottoni, Lead, Bassi, Campane e percussioni | as in the game; "Grand Piano" in the hint stays (registry name) |
| Copy as Text (game menu item) | «Copia come testo» | |
| Light / Full edition | versione Light / versione Full | edition names stay; "app desktop (Full)" |
| Installer (updater) | programma di installazione | |
| Untitled song | Brano senza titolo | |
| Durations / sizes | circa {n} min / circa {n} h; MB / GB | |
| Decimals | comma: "451,6", "m:ss,ss", "3:41,50" | the editor formats and parses both |
| Percent | "{value} %" as the source writes it | |
| Electron menus | Modifica, Visualizza, Finestra, Annulla, Ripeti, Taglia, Copia, Incolla, Seleziona tutto, Dimensioni reali, Ingrandisci, Riduci, Riduci a icona | system wording |
