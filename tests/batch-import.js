/**
 * Many files into songs (docs/flows/batch-import.md): the queue, its questions, the stems, Stop and a second start, one
 * song in two files, a folder that fails. The importer, the song builder, the stem engine and the folder are stand-ins.
 *
 *   node tests/batch-import.js
 */
import assert from 'node:assert/strict';
import { createBatch, newBatchState } from '../src/importers/batch/batchImport.js';
import { LIST_NAME } from '../src/importers/batch/importedSongs.js';

const quiet = console.error;
const later = (value) => new Promise((resolve) => { setTimeout(resolve, 1, value); });

/** A folder in memory. `full` = writing a song fails from then on. */
function folderOf(files = new Map()) {
  return {
    files: async () => [...files.keys()],
    read: async (name) => files.get(name) ?? null,
    song: async (name) => new Blob([files.get(name)]),
    write: async (name, data) => {
      if (files.inUse === name) throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
      if (files.full && name !== LIST_NAME) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      files.set(name, typeof data === 'string' ? data : await data.text());
    },
    content: files,
    songs: () => [...files.keys()].filter((name) => name !== LIST_NAME).sort(),
  };
}

/**
 * Files by what is in them: `notes` make the song, `asks` opens a window (the likeliest answer is 2), `fails` throws,
 * `broken` and `songs` as an importer says them.
 */
const file = (name, content = {}) => ({ file: Object.assign(new Blob([JSON.stringify(content)]), { name }), entry: {}, content });

function importer(log) {
  const run = async (item, { signal, onWindow, onProgress }) => {
    const content = JSON.parse(await item.file.text());
    onProgress(`reading ${item.file.name}`);
    log.open = (log.open ?? 0) + 1;
    log.most = Math.max(log.most ?? 0, log.open);
    try {
      await later();
      if (signal.aborted) return null;
      if (content.fails) throw new Error(content.fails);
      if (content.nothing) return null;
      let answer = 0;
      for (let question = 0; question < (content.asks ?? 0); question++) {
        answer = await new Promise((resolve) => {
          let seq = 0;
          signal.addEventListener('abort', () => resolve(null));
          const buttons = [{ label: 'Other', primary: false, disabled: false, click: 1 }, { label: 'Continue', primary: true, disabled: content.closed === true, click: 2 }];
          onWindow({ window: { title: item.file.name, buttons }, seq, busy: false, use: (call) => { seq += 1; resolve(call); return seq; } });
        });
        onWindow(null);
        if (answer === null) return null;
        await later();
      }
      return {
        artist: 'Band', title: content.title ?? item.file.name, notice: content.notice ?? '', broken: content.broken ?? '', songs: content.songs ?? 1,
        barStarts: [0, 2], parts: [{ name: 'Lead', type: 1 }], score: { file: new Blob([`${content.notes ?? item.file.name}/${item.song}`]) }, answer,
      };
    } finally {
      log.open -= 1;
    }
  };
  return run;
}

/** The stems of a song: its text and "stems". `rules[text]`: "fails", "split already". */
const splitter = (log, rules = {}) => async (song, { name, signal, onProgress, onEstimate }) => {
  const text = await song.text();
  log.split.push(name);
  onEstimate(100);
  onProgress('halfway', 0.5);
  await later();
  if (signal.aborted) throw new Error('cancelled');
  if (rules[text] === 'fails') throw new Error('out of memory');
  if (rules[text] === 'split already') return null;
  return { blob: new Blob([`${text} + stems`]), note: rules[text] === 'one guitar track' ? 'the guitars stay together' : '' };
};

function setUp(files, { folder = folderOf(), keepBroken = false, build, stems = null, patience } = {}) {
  const log = { built: [], split: [] };
  const state = newBatchState();
  const batch = createBatch({
    files, folder, keepBroken, state, read: importer(log), split: stems && splitter(log, stems), ...(patience ? { patience } : {}),
    build: build ?? (async (draft) => {
      await later();
      log.built.push([draft.title, draft.answer]);
      return { blob: new Blob([`${draft.title} ${draft.answer}`]), filename: `Band - ${draft.title} v1.sngzip`, warnings: draft.title === 'Long' ? ['notes after the end'] : [] };
    }),
  });
  const kinds = () => state.results.map(({ kind, source }) => `${kind} ${source}`);
  /** The next question on screen; its answer lets the queue go on. */
  const question = async () => {
    for (let i = 0; i < 400 && !state.question && state.phase !== 'over'; i++) await later();
    return state.question;
  };
  const answered = async (number) => { for (let i = 0; i < 400 && state.question?.number === number; i++) await later(); };
  return { batch, state, folder, log, kinds, question, answered };
}

// --- the usual run: a good song, a broken file, a failure, an empty one, a remark, a warning
{
  const { batch, state, folder, kinds } = setUp([
    file('a.x', { title: 'A' }), file('b.x', { title: 'B', broken: 'no beats' }), file('c.x', { fails: 'damaged' }), file('d.x', { nothing: true }),
    file('e.x', { title: 'E', notice: 'bars moved' }), file('f.x', { title: 'Long' }),
  ]);
  await batch.run();
  assert.equal(state.phase, 'over');
  assert.equal(state.error, null);
  assert.deepEqual(kinds(), ['saved a.x', 'broken b.x', 'failed c.x', 'failed d.x', 'saved e.x', 'saved f.x'], 'one broken file does not end the queue');
  assert.deepEqual(folder.songs(), ['Band - A v1.sngzip', 'Band - E v1.sngzip', 'Band - Long v1.sngzip']);
  assert.equal(state.results[2].error.message, 'damaged');
  assert.deepEqual(state.results.slice(4).map(({ notes }) => notes), [['bars moved'], ['notes after the end']]);
  assert.ok(state.secondsPerSong > 0);

  // The same folder again: what is there is skipped, the broken one is wanted this time.
  const again = setUp([file('a.x', { title: 'A' }), file('b.x', { title: 'B', broken: 'no beats' }), file('e.x', { title: 'E', notice: 'bars moved' })], { folder, keepBroken: true });
  await again.batch.run();
  assert.deepEqual(again.kinds().sort(), ['saved b.x', 'there a.x', 'there e.x']);
  assert.deepEqual(again.log.built.map(([title]) => title), ['B'], 'nothing is built twice');
  assert.deepEqual(again.state.results.find(({ kind }) => kind === 'saved').notes, ['no beats']);

  // A song the player deleted comes back.
  folder.content.delete('Band - A v1.sngzip');
  const third = setUp([file('a.x', { title: 'A' })], { folder });
  await third.batch.run();
  assert.deepEqual(third.kinds(), ['saved a.x']);
}

// --- the next file is read while a song is built: one ahead, and the window speaks of the song it names
{
  const files = [1, 2, 3, 4, 5].map((n) => file(`s${n}.x`, { title: `S${n}` }));
  const said = [];
  const run = setUp(files, { build: async (draft, say) => {
    say(`building ${draft.title}`);
    await later(); await later(); await later();
    said.push([run.state.current, run.state.status, run.log.open ?? 0]);
    return { blob: new Blob([draft.title]), filename: `${draft.title}.sngzip`, warnings: [] };
  } });
  await run.batch.run();
  assert.deepEqual(said.map(([current, status]) => [current, status]), [1, 2, 3, 4, 5].map((n) => [`s${n}.x`, `building S${n}`]));
  assert.ok(run.log.most <= 2, 'one file ahead, no more');
  assert.deepEqual(run.kinds(), [1, 2, 3, 4, 5].map((n) => `saved s${n}.x`), 'in the order of the files');
  assert.deepEqual([run.state.left, run.state.phase], [0, 'over']);
}

// --- the same file twice in the list, read at the same time: one song
{
  const { batch, kinds, folder } = setUp([file('a.x', { title: 'A' }), file('a.x', { title: 'A' }), file('a.x', { title: 'A' })]);
  await batch.run();
  assert.deepEqual(kinds().sort(), ['saved a.x', 'there a.x', 'twin a.x']);
  assert.equal(folder.songs().length, 1);
}

// --- names: another version of a song gets a number, the same notes in another file are one song
{
  const { batch, kinds, folder } = setUp([
    file('song_m.x', { title: 'S', notes: 'one' }), file('song_p.x', { title: 'S', notes: 'one' }), file('song_v2.x', { title: 'S', notes: 'two' }), file('song_v3.x', { title: 's', notes: 'three' }),
  ]);
  await batch.run();
  assert.deepEqual(kinds(), ['saved song_m.x', 'twin song_p.x', 'saved song_v2.x', 'saved song_v3.x']);
  assert.deepEqual(folder.songs(), ['Band - S v1 (2).sngzip', 'Band - S v1.sngzip', 'Band - s v1 (3).sngzip'], 'Windows does not tell S from s');
  const again = setUp([file('song_p.x', { title: 'S', notes: 'one' })], { folder });
  await again.batch.run();
  assert.deepEqual(again.kinds(), ['there song_p.x'], 'the second file of a song is known too');
  const long = setUp([file('l.x', { title: 'L'.repeat(300) }), file('j.x', { title: '長'.repeat(300) })]);
  await long.batch.run();
  assert.ok(long.folder.songs().every((name) => /\.sngzip$/.test(name) && new TextEncoder().encode(name).length < 240), 'a name every folder takes');
}

// --- several songs in one file
{
  const { batch, state, folder, kinds } = setUp([file('many.x', { title: 'M', songs: 3 }), file('z.x', { title: 'Z' })]);
  await batch.run();
  assert.deepEqual(kinds(), ['saved many.x', 'saved many.x', 'saved many.x', 'saved z.x']);
  assert.equal(state.total, 4);
  const again = setUp([file('many.x', { title: 'M', songs: 3 })], { folder });
  await again.batch.run();
  assert.deepEqual(again.kinds(), ['there many.x', 'there many.x', 'there many.x']);
}

// --- questions come at the end, one read ahead, the answers are saved after the last one
{
  const { batch, state, log, kinds, question, answered } = setUp([
    file('q1.x', { title: 'Q1', asks: 1 }), file('a.x', { title: 'A' }), file('q2.x', { title: 'Q2', asks: 2 }), file('q3.x', { title: 'Q3', asks: 1 }), file('b.x', { title: 'B' }),
  ]);
  const running = batch.run();
  const first = await question();
  assert.deepEqual(kinds(), ['saved a.x', 'saved b.x'], 'everything that needs nobody is done first');
  assert.deepEqual([first.number, first.count, first.shown.window.title], [1, 3, 'q1.x']);
  await later(); await later(); await later();
  assert.equal(log.open, 2, 'the next question waits already, no third one');
  first.shown.use(1);
  await answered(1);
  const second = await question();
  assert.deepEqual([second.number, second.shown.window.title], [2, 'q2.x']);
  second.shown.use(2);
  await later(); await later(); await later();
  assert.deepEqual(log.built.map(([title]) => title), ['A', 'B'], 'nothing is saved while the player answers');
  while (state.question) {
    const now = state.question;
    now.shown.use(2);
    for (let i = 0; i < 50 && state.question === now; i++) await later();
  }
  await running;
  assert.deepEqual(kinds().slice(2).sort(), ['saved q1.x', 'saved q2.x', 'saved q3.x']);
  assert.deepEqual(log.built.slice(2).sort(), [['Q1', 1], ['Q2', 2], ['Q3', 2]], "the player's answer counts");
  assert.equal(state.waiting, 0);
}

// --- Default for all, with a song that has no default
{
  const { batch, state, log, kinds, question, answered } = setUp([
    file('q1.x', { title: 'Q1', asks: 1 }), file('q2.x', { title: 'Q2', asks: 1 }), file('q3.x', { title: 'Q3', asks: 2 }), file('q4.x', { title: 'Q4', asks: 1, closed: true }), file('q5.x', { title: 'Q5', asks: 1 }),
  ]);
  const running = batch.run();
  (await question()).shown.use(1);
  await answered(1);
  await question();
  batch.takeDefaults();
  await running;
  assert.equal(state.question, null);
  assert.deepEqual(log.built.sort(), [['Q1', 1], ['Q2', 2], ['Q3', 2], ['Q5', 2]]);
  assert.deepEqual(kinds().sort(), ['saved q1.x', 'saved q2.x', 'saved q3.x', 'saved q5.x', 'unanswered q4.x']);
}

// --- Stop while the player is asked: the answers given are saved, the rest is left for the next start
{
  const { batch, state, folder, kinds, question, answered } = setUp([1, 2, 3, 4].map((n) => file(`q${n}.x`, { title: `Q${n}`, asks: 1 })));
  const running = batch.run();
  (await question()).shown.use(2);
  await answered(1);
  await question();
  batch.stop();
  await running;
  assert.deepEqual(kinds().sort(), ['saved q1.x', 'unanswered q2.x', 'unanswered q3.x', 'unanswered q4.x']);
  assert.equal(state.phase, 'over');
  assert.deepEqual(folder.songs(), ['Band - Q1 v1.sngzip']);
}

// --- Stop in the middle: the song being built is finished, the rest is left
{
  const files = [1, 2, 3, 4].map((n) => file(`s${n}.x`, { title: `S${n}`, asks: n === 1 ? 1 : 0 }));
  let run = null;
  run = setUp(files, { build: async (draft) => {
    if (draft.title === 'S3') run.batch.stop();
    await later();
    return { blob: new Blob([draft.title]), filename: `${draft.title}.sngzip`, warnings: [] };
  } });
  await run.batch.run();
  assert.deepEqual(run.kinds(), ['saved s2.x', 'saved s3.x', 'unanswered s1.x']);
  assert.equal(run.state.left, 1);
  assert.deepEqual(run.folder.songs(), ['S2.sngzip', 'S3.sngzip']);
}

// --- a full disk ends the queue at once, a song that cannot be built does not
{
  console.error = () => {};
  const files = new Map();
  files.full = true;
  const full = setUp([file('a.x', { title: 'A' }), file('b.x', { title: 'B' })], { folder: folderOf(files) });
  await full.batch.run();
  assert.match(full.state.error.message, /no space left/);
  assert.deepEqual([full.kinds(), full.state.left], [[], 1]);
  const gone = setUp([file('a.x')], { folder: { ...folderOf(), files: async () => { throw new Error('the folder is gone'); } } });
  await gone.batch.run();
  assert.match(gone.state.error.message, /gone/);
  console.error = quiet;
  const unbuilt = setUp([file('a.x', { title: 'A' }), file('b.x', { title: 'B' })], { build: async ({ title }) => {
    if (title === 'A') throw new Error('no title');
    return { blob: new Blob(['b']), filename: 'B.sngzip', warnings: [] };
  } });
  await unbuilt.batch.run();
  assert.deepEqual(unbuilt.kinds(), ['failed a.x', 'saved b.x']);
}

// --- the stems: after the questions, into the same files, once
{
  const files = () => [file('a.x', { title: 'A' }), file('q.x', { title: 'Q', asks: 1 }), file('m.x', { title: 'A', notes: 'a.x' }), file('b.x', { title: 'B' }), file('c.x', { title: 'C' }), file('d.x', { title: 'D', broken: 'no beats' })];
  const stems = { 'B 0': 'fails', 'C 0': 'split already', 'Q 2': 'one guitar track' };
  const { batch, state, log, folder, question } = setUp(files(), { stems });
  const running = batch.run();
  await question();
  assert.deepEqual(log.split, [], 'the questions come first');
  assert.equal(state.stems, null);
  batch.takeDefaults();
  await running;
  assert.deepEqual(log.split, ['Band - A v1.sngzip', 'Band - B v1.sngzip', 'Band - C v1.sngzip', 'Band - Q v1.sngzip'], 'one song in two files is split once');
  assert.equal(folder.content.get('Band - A v1.sngzip'), 'A 0 + stems');
  assert.equal(folder.content.get('Band - B v1.sngzip'), 'B 0', 'a failed split leaves the song as it was');
  assert.deepEqual([state.stems.total, state.stems.over, state.stems.done, state.withoutStems], [4, 4, 2, 1]);
  assert.deepEqual(state.stems.failed.map(({ song, source, error }) => [song, source, error.message]), [['Band – B', 'b.x', 'out of memory']]);
  assert.deepEqual(state.results.find(({ source }) => source === 'q.x').notes, ['the guitars stay together']);
  assert.ok(state.stems.measured && state.stems.secondsPerSong < 100, 'measured, no longer the estimate');

  // A second start splits only what has no stems yet, from the file as it is now.
  folder.content.set('Band - B v1.sngzip', 'B edited');
  const again = setUp(files(), { folder, stems: {} });
  await again.batch.run();
  assert.deepEqual([again.log.built, again.log.split, folder.content.get('Band - B v1.sngzip')], [[], ['Band - B v1.sngzip'], 'B edited + stems']);
  const third = setUp(files(), { folder, stems: {} });
  await third.batch.run();
  assert.deepEqual([third.log.split, third.state.stems, third.state.withoutStems], [[], null, 0]);
}

// --- songs imported without stems get them with a later start; a new song in a taken name has none
{
  const { batch, folder } = setUp([file('a.x', { title: 'A' })]);
  await batch.run();
  const later1 = setUp([file('a.x', { title: 'A' }), file('b.x', { title: 'A', notes: 'other' })], { folder, stems: {} });
  await later1.batch.run();
  assert.deepEqual(later1.log.split.sort(), ['Band - A v1 (2).sngzip', 'Band - A v1.sngzip']);
}

// --- Stop during the stems: the song at work keeps its full mix, the next start goes on
{
  const files = [1, 2, 3].map((n) => file(`s${n}.x`, { title: `S${n}` }));
  const { batch, state, log, folder } = setUp(files, { stems: {} });
  const running = batch.run();
  for (let i = 0; i < 400 && log.split.length < 2; i++) await later();
  batch.stop();
  await running;
  assert.deepEqual([state.stems.done, state.withoutStems, state.left, state.stems.failed], [1, 2, 0, []]);
  assert.equal(folder.content.get('Band - S2 v1.sngzip'), 'S2 0');
  const again = setUp(files, { folder, stems: {} });
  await again.batch.run();
  assert.deepEqual(again.log.split, ['Band - S2 v1.sngzip', 'Band - S3 v1.sngzip']);
}

// --- three failures in a row are the computer's; a song file in use is the song's, a full disk the folder's
{
  const warn = console.warn;
  console.warn = () => {};
  const files = [1, 2, 3, 4, 5].map((n) => file(`s${n}.x`, { title: `S${n}` }));
  const bad = setUp(files, { stems: Object.fromEntries(files.map((_, n) => [`S${n + 1} 0`, 'fails'])) });
  await bad.batch.run();
  assert.deepEqual([bad.log.split.length, bad.state.stems.failed.length, bad.state.withoutStems, bad.state.error], [3, 3, 5, null]);
  const busy = setUp(files, {});
  await busy.batch.run();
  busy.folder.content.inUse = 'Band - S2 v1.sngzip';
  const held = setUp(files, { folder: busy.folder, stems: {} });
  await held.batch.run();
  assert.deepEqual([held.state.stems.done, held.state.stems.failed.map(({ error }) => error.code)], [4, ['importers.fileInUse']]);
  console.error = () => {};
  const full = setUp(files.slice(0, 2), {});
  await full.batch.run();
  full.folder.content.full = true;
  const over = setUp(files.slice(0, 2), { folder: full.folder, stems: {} });
  await over.batch.run();
  assert.match(over.state.error.message, /no space left/);
  assert.equal(over.log.split.length, 1);
  console.error = quiet;
  console.warn = warn;
}

// --- nobody answers: the stems go first, then the questions wait as long as it takes
{
  const { batch, state, log, kinds, question, answered } = setUp([
    file('q1.x', { title: 'Q1', asks: 1 }), file('a.x', { title: 'A' }), file('q2.x', { title: 'Q2', asks: 1 }), file('q3.x', { title: 'Q3', asks: 1 }),
  ], { stems: {}, patience: 60 });
  const running = batch.run();
  (await question()).shown.use(1);
  await answered(1);
  await question();
  for (let i = 0; i < 400 && !log.split.length; i++) await later();
  assert.deepEqual(kinds(), ['saved a.x', 'saved q1.x'], 'the answer given is saved');
  const asked = await (async () => { for (let i = 0; i < 400 && !(state.question && state.stems); i++) await later(); return state.question; })();
  assert.deepEqual(log.split, ['Band - A v1.sngzip', 'Band - Q1 v1.sngzip']);
  assert.deepEqual([asked.number, asked.count, state.waiting], [1, 2, 2]);
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(state.phase, 'asking', 'no second time');
  batch.takeDefaults();
  await running;
  assert.deepEqual(log.split.slice(2), ['Band - Q2 v1.sngzip', 'Band - Q3 v1.sngzip']);
  assert.deepEqual([state.stems.done, state.withoutStems, state.waiting], [4, 0, 0]);
}

// --- a player who listens for long is there
{
  const { batch, state, log, question } = setUp([file('q1.x', { title: 'Q1', asks: 1 })], { stems: {}, patience: 60 });
  const running = batch.run();
  await question();
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    batch.seen();
  }
  assert.deepEqual([state.phase, log.split], ['asking', []]);
  // Stop: no stems either.
  batch.stop();
  await running;
  assert.deepEqual([log.split, state.phase], [[], 'over']);
}

console.log('batch-import: the queue, questions, defaults, stop, second start, twins, names, a full disk, the stems');
