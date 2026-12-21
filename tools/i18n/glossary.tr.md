# Song Editor glossary: Turkish (tr)

Extends the game's Turkish glossary (`tools/localization/glossary.tr.md` in the game repo), which wins on any conflict:
polite "siz", hints and dialog text in the polite imperative (-in / -ın / -un / -ün: "Seçin", "Ekleyin"), buttons and
menu items as a bare imperative or noun ("Kaydet", "İçe aktar", "Yeni şarkı"), song data / stem names / note names in
Latin, quotes “…”, ellipsis …, Turkish İ / I in capitals (the editor sets `<html lang="tr">`, so CSS `uppercase` maps
i to İ), the percent sign before the number ("%{percent}"). **Never a suffix on a placeholder**: the suffix goes on a
noun after it ("“{track}” kanalını", "{code} koduyla", "{action} düğmesini kullanın", "“{title}” şarkısına"), or the
placeholder stands alone after a colon. First pass 2026-11-20 (AI); native review pending. Plurals (vue-i18n): two
forms `one | other`; a noun after a number stays singular, so both forms are often the same.

| English | Turkish | Note |
|---|---|---|
| Part (playable part from tabs) | Partisyon (pl. partisyonlar) | as in the game; "Partisyonu düzenle", "Piyano partisyonu oluştur"; never "parça" (reads as "song") |
| Audio track | Ses kanalı; short: Kanal | game: track / stem = Kanal; "Ses kanalı ekle"; lane button "Kanal ekle"; fallback names "Kanal {n}", "Ses {n}" |
| Score track (track of a Guitar Pro / Songsterr file) | Kanal | the same word; context tells it apart ("İşaretlediğiniz her kanal oyunda bir partisyon olur") |
| Lyrics track | Söz kanalı | |
| Song (being edited) / project | Şarkı / proje | "proje" only in technical errors |
| Editor (the program, in prose) | editör | product name "Song Editor" / "Louditude Song Editor" stays Latin, never with a suffix ("Song Editor uygulamasında") |
| Sync / sync point / to sync | Senkron / senkron noktası (pl. senkron noktaları) / senkronlamak | buttons "Senkron ekle" (12 chars), "Senkronu sil ({count})", "Önce senkronla" |
| Lane (row of the track view) | Şerit | "soldaki şeritler", "IŞIKLAR şeritleri" |
| Playhead / cursor | Oynatma imleci / imleç | "Oynatma imlecinde böl (S)" |
| Waveform | Dalga formu | |
| Stems / split into stems | Stem / Stem'lere ayır | apostrophe like the game's Pad'ler, Delay'ler; stem names stay English (Drums, Bass, Vocals, Guitar, Piano, Other) |
| Stem separation / stem engine | Stem ayırma / stem motoru | "Stem ayırma kuruluyor"; the setup step "track splitter" = kanal ayırıcı |
| Split (the stem split, the action) | Ayırma / ayır | "Yeniden ayır", "Ayırmayı durdur"; split a block = böl ("Böl") |
| Split guitars by part | Gitarları partisyona göre ayır | |
| Split by notes | Notalara göre ayır | |
| Merge tracks | Kanalları birleştir; the merged track = birleşen kanal | |
| Full mix / mix | tam miks / miks | |
| Checklist | Kontrol listesi | "Şarkı kontrol listesi"; tag "optional" = opsiyonel (narrow tag) |
| Stage lights / lights | Sahne ışıkları / Işıklar | lane caption IŞIKLAR |
| Light block / cue | Işık bloğu / ışık değişimi | |
| Primary / Secondary / Accent (light lanes) | Ana / İkincil / Vurgu | |
| Light behaviours Steady / Pulse / On the beat / Follows a track / Off | Sabit / Nabız / Vuruşta / Kanalı izler / Kapalı | fade slider at 0 ("cut") = anında |
| Song sections (prose: chorus, solo) | nakarat, solo | section names as data stay Latin: Intro, Verse, Chorus |
| Sheet (notation under the lanes) | Nota sayfası | game: Sheet = Nota sayfası |
| Score / score file / notation | Nota dosyası / nota | "score timing" = nota zamanlaması; never "puan" (that is the game's score) |
| Bar / bar grid | Ölçü / ölçü ızgarası | "Ölçü {from}–{to}", "ölçü ölçü" (bar by bar) |
| Beat | Vuruş | "1. ve 3. vuruş", "Kaydır (vuruş)" |
| Metronome / click | Metronom | the transport's CLICK chip = METRONOM (8 chars), so it cannot read as a mouse click |
| Playback / Play (audio) | Oynat; Pause = Duraklat | the editor's Play is audio playback; the game's Play a Song = “Şarkı çal” (kept as the game names it) |
| Preview (clip in the song list; listening in a dialog) | Önizleme | "Önizleme sesi", "Partisyon önizlemesinin sesi"; Listen / Stop = Dinle / Durdur |
| Cover | Kapak / kapak görseli | |
| Import / export | İçe aktar / dışa aktar | dialog and card titles "PSARC içe aktar", "Songsterr içe aktar"; as a feature name "Songsterr içe aktarma" (no suffix on Songsterr) |
| Install (FFmpeg, yt-dlp, stem engine) | Kur / kurulum | "Kur", "yt-dlp kurulamadı"; the launcher installs the game with "Yükle" (Steam wording) |
| Upload / download | Yükle / İndir | |
| Tuning / tuning preset | Akort | select label just "Akort"; Custom = Özel; "String {n}" = Tel {n} |
| Base frequency (A4) | Kaydın A4 frekansı | cents = sent; decimals with a comma (451,6) |
| Capo | Kapo | |
| Preset / tone / factory preset | Preset (pl. presetler) / hazır preset | Rocksmith "tones" = Tonlar (import progress only) |
| Preset switch / preset change | Preset geçişi / preset değişimi | |
| Effect chain / bypass | Efekt zinciri / Bypass | |
| Offset / shift | Kaydırma / kaydır | "Seviye kaydırma", "Kanalı kaydır", "Kaydır (sn)" |
| Loudness / loudness curve | Loudness / Loudness eğrisi | the mastering word, kept English like LUFS; pitch = ses yüksekliği ("Ses yüksekliğine göre ayır") |
| Lyrics / line / syllable | Şarkı sözleri (short: Sözler) / satır / hece | the syntax example "şar- kı" → "şarkı" |
| Timestamp | Zaman damgası | |
| Song info / artist / title / credits | Şarkı bilgileri / Sanatçı / Şarkı adı / Emeği geçenler | in prose: "Şarkı bilgileri penceresinde" |
| Light / Full edition | Light sürümü / tam sürüm | edition name "Light" stays |
| Installer | Yükleyici | updater window |
| Untitled (song / track) | Adsız şarkı / Adsız | the stand-in for a missing name sits in “…” before a noun ("“Adsız” kanalını") |
| Middle C | orta C | note names in Latin, like the game |
| Backing track (YouTube clip kind) | Altyapı (backing track) | Playthrough stays |
| Durations | yaklaşık {n} dk / yaklaşık {n} sa | as in the game ("3 sa 12 dk") |
| Seconds | sn | "{value} sn"; the end field "Yeni bitiş (d:ss.ss)" |
| Percent | %{value} | sign before the number |
