/* global louditude, TEXTS */
/**
 * FeedPak Import: reads a .feedpak song package and hands it to the editor as a song draft (docs/flows/import-feedpak.md).
 */
import { writeScore } from "../shared/notation.js";
import { chooseTracks, openAudio } from "./audio.js";
import { readLyrics } from "./lyrics.js";
import { failure, list, openPack, text } from "./pack.js";
import { openParts, readPart, spanOf, splitHands } from "./parts.js";
import { readPresets } from "./sounds.js";
import { addKeySignatures, keySignatureOf, readSections, readTimeline } from "./timeline.js";

const IMAGES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

const translator = (language) => (key, params = {}) => (TEXTS[language]?.[key] ?? TEXTS.en[key] ?? "").replace(/\{(\w+)\}/g, (_, name) => params[name] ?? "");

/** A song without its cover or its lyrics is still a song. */
const optional = (what, promise) => promise.catch((error) => {
  console.warn(`[feedpak] ${what} skipped`, error);
  return null;
});

async function readCover({ manifest, bytes }) {
  const type = IMAGES[text(manifest.cover).split(".").at(-1).toLowerCase()];
  const data = type && (await bytes(manifest.cover));
  return data?.length ? new Blob([data], { type }) : null;
}

/** The beats, tempos and sections of the song: from a file of their own, in older packages from the first part that has them. */
async function readSong(pack, parts) {
  const own = (await optional("the timeline", pack.json(pack.manifest.song_timeline))) ?? {};
  const charts = parts.map(({ chart }) => chart).filter(Boolean);
  const measures = parts.map(({ notation }) => list(notation?.measures)).find(({ length }) => length) ?? [];
  const first = (key) => [own, ...charts].map((source) => list(source[key])).find(({ length }) => length) ?? [];
  // A package with nothing but staff notation has its bars there.
  const signatures = measures.filter(({ ts }) => ts).map(({ t, ts }) => ({ time: t, ts }));
  const tempos = measures.filter(({ tempo }) => tempo).map(({ t, tempo }) => ({ time: t, bpm: tempo }));
  return {
    beats: first("beats"),
    sections: first("sections"),
    tempos: first("tempos").length ? first("tempos") : tempos,
    time_signatures: first("time_signatures").length ? first("time_signatures") : signatures,
    keys: measures.filter(({ ks }) => Number.isInteger(ks)).map(({ t, ks }) => ({ time: t, fifths: ks })),
  };
}

async function openSong(file) {
  const pack = await openPack(file);
  const { parts, unread } = await openParts(pack);
  const audio = await openAudio(pack);
  if (!audio.mix && !audio.stems.length) throw failure("noSound");
  const played = parts.map((part) => ({ part, span: spanOf(part), on: true })).filter(({ span }) => span.last >= 0);
  return { pack, played, unread, audio, cover: await optional("cover", readCover(pack)) };
}

async function makeDraft({ song, useStems, stems }, { progress, decodeAudio }, t) {
  const { pack, played, unread, audio, cover } = song;
  const { manifest } = pack;
  progress(t("feedpakImport.progress.notation"));
  // The bars are the same whichever parts are wanted.
  const source = await readSong(pack, played.map(({ part }) => part));
  const timeline = readTimeline(source, {
    first: Math.min(...played.map(({ span }) => span.first)),
    // A slip in the notes does not make a song longer than its recording.
    last: Math.min(manifest.duration > 0 ? manifest.duration : Infinity, Math.max(...played.map(({ span }) => span.last))),
  });
  const keys = list((await optional("the keys", pack.json(manifest.keys)))?.events).map((event) => ({ time: event?.t, fifths: keySignatureOf(event ?? {}) }));
  addKeySignatures(timeline, keys.length ? keys : source.keys);
  const rigs = list((await optional("the sounds", pack.json(manifest.rigs)))?.rigs);

  const tracks = [];
  const parts = [];
  let a4 = 440;
  for (const { part } of played.filter(({ on }) => on)) {
    const read = readPart(part, timeline.tickOf);
    if (!read) continue;
    if (read.a4 && a4 === 440) a4 = read.a4;
    const hands = read.type === "piano" ? splitHands(read) : [read];
    parts.push({
      name: part.name,
      type: read.type,
      tracks: hands.map((_, index) => tracks.length + index),
      hands: hands.length > 1 ? hands.map(({ hand }) => hand) : [],
      // The capo is in the score.
      presets: readPresets(part, rigs),
    });
    tracks.push(...hands.map((hand) => ({ ...hand, name: hand.hand ? `${part.name} (${hand.hand})` : part.name })));
  }
  if (!parts.length) throw failure("noParts");
  const about = { title: text(manifest.title), artist: text(manifest.artist), album: text(manifest.album) };
  const score = writeScore({ song: about, bars: timeline.bars, sections: readSections(source.sections, timeline), parts: tracks });

  progress(t("feedpakImport.progress.audio"));
  const { tracks: recordings, refused } = await chooseTracks(audio, useStems, decodeAudio);
  const preview = await optional("preview", openAudio({ manifest: { stems: [{ id: "full", file: manifest.preview }] }, bytes: pack.bytes }));
  const notices = [
    timeline.guessed && t("feedpakImport.guessedBars"),
    unread.length > 0 && t("feedpakImport.unread", { names: unread.join(", ") }),
    refused && t("feedpakImport.stemsRefused"),
  ];
  return {
    ...about,
    year: text(manifest.year),
    author: text(list(manifest.authors)[0]?.name ?? list(manifest.authors)[0] ?? ""),
    credits: list(manifest.authors).map((author) => text(author?.name ?? author)).filter(Boolean).join(", "),
    cover,
    preview: preview?.mix ?? null,
    findAlbum: !cover,
    audio: recordings,
    score: { name: "score.gp", file: new Blob([score]) },
    parts,
    barStarts: timeline.bars.map(({ start }) => Math.max(0, timeline.timeOf(start))),
    a4,
    lyrics: await readLyrics(pack, recordings),
    stems: recordings.length === 1 ? stems : null,
    notice: notices.filter(Boolean).join(" ").slice(0, 200),
  };
}

louditude.onImport(async (context) => {
  const t = translator(context.language);
  /** Our own errors carry a code. */
  const work = (action) => async () => {
    try {
      return await action();
    } catch (error) {
      console.error("[feedpak]", error);
      throw new Error((error.code && t(`feedpakImport.errors.${error.code}`, error.params)) || error.message);
    }
  };
  // Many files: there is nothing to choose for all of them.
  if (context.batch?.song === null) return {};

  context.progress(t("feedpakImport.progress.reading"));
  const song = await work(() => openSong(context.file))();
  const { played, unread, audio, cover, pack } = song;
  const start = { song, useStems: audio.stems.length > 0, stems: null };
  if (context.batch) return work(() => makeDraft(start, context, t))();

  return context.dialog((data, { close }) => {
    const wanted = played.filter(({ on }) => on);
    const oneTrack = audio.mix && !data.useStems;
    return {
      title: [text(pack.manifest.artist), text(pack.manifest.title)].filter(Boolean).join(" — "),
      content: [
        cover && { type: "image", file: cover, width: 96, height: 96 },
        { type: "heading", text: t("feedpakImport.partsHeading") },
        ...played.map((entry) => ({ type: "switch", bind: [entry, "on"], label: entry.part.name })),
        !played.length && { type: "alert", kind: "warning", text: t("feedpakImport.errors.noParts") },
        unread.length > 0 && { type: "alert", kind: "warning", text: t("feedpakImport.unread", { names: unread.join(", ") }) },
        audio.mix && audio.stems.length > 0 && { type: "switch", bind: "useStems", label: t("feedpakImport.useStems", { names: audio.stems.map(({ name }) => name).join(", ") }) },
        oneTrack && { type: "stems", bind: "stems", guitars: wanted.filter(({ part }) => part.kind === "guitar").map(({ part }) => part.name) },
      ],
      buttons: [{ label: t("feedpakImport.import"), primary: true, disabled: !wanted.length, click: work(async () => close(await makeDraft(data, context, t))) }],
    };
  }, start);
});
