/**
 * Album name, year and cover for an "artist — title" pair, decided automatically.
 *
 * Runs in the page, both editions (New song, Song info → Find cover, songs of importers:
 * src/services/AlbumLookupService.js), and in the command-line tools.
 * In a page Deezer is skipped: it sends no CORS header (iTunes, MusicBrainz,
 * Cover Art Archive and Apple's artwork host do), and the browser keeps its own
 * User-Agent.
 *
 * Three free, keyless services are asked in parallel:
 *   iTunes Search    best hit rate, cover up to 1200px+, dates sometimes of a reissue
 *   Deezer           cover 1000px, likes to return singles
 *   MusicBrainz      open data, best at telling the original album from a
 *                    compilation by its first release date, weak at picking the
 *                    album of a very popular song; covers via Cover Art Archive
 *
 * Decision (tuned on a sample of 55 songs): drop remixes / singles /
 * EPs / live albums / compilations unless the tab title asks for that version,
 * take the album at least two services agree on; with no agreement,
 * iTunes > MusicBrainz > Deezer. The year is the album's first release per
 * MusicBrainz, falling back to iTunes / Deezer (often a reissue date).
 */

/** MusicBrainz asks for an identifying User-Agent with a way to reach the app. */
const USER_AGENT = 'louditude-music-editor/1.0 ( https://editor.louditude.com )';

/** MusicBrainz allows one request per second per client. */
const MUSICBRAINZ_INTERVAL_MS = 1100;
let lastMusicBrainzCall = 0;

/** A page (browser or Electron renderer), not Node: no Deezer, no User-Agent header (see the top). */
const IN_PAGE = typeof window !== 'undefined' && typeof document !== 'undefined';
const REQUEST_HEADERS = IN_PAGE ? {} : { 'User-Agent': USER_AGENT };

/**
 * Tie-break when services disagree. iTunes was right most often in the sample;
 * MusicBrainz recording search drowns popular songs in live versions.
 */
const SOURCE_PRIORITY = { itunes: 3, musicbrainz: 2, deezer: 1 };

/** Words that mark a non-original release. Allowed only when the tab title uses them. */
const VERSION_MARKERS = {
  live: /\blive\b|\bunplugged\b|\bconcert\b/i,
  acoustic: /\bacoustic\b|\bunplugged\b/i,
  remix: /\bremix(es|ed)?\b/i,
  single: /\s-\s*(single|ep)\b|\bsingle\b|\bep\b/i,
  compilation: /greatest|best of|\bhits\b|\bsingles\b|collection|anthology|essential|ultimate|definitive|b-sides|rarities|nostalgia|soundtrack|karaoke|tribute|workout|\bnow\b|anos \d0|years/i,
};

/** Edition qualifiers that do not change which album it is. */
const EDITION_QUALIFIER =
  /\s*[([][^)\]]*(deluxe|remaster|edition|version|expanded|anniversary|bonus|itunes|explicit|mono|stereo)[^)\]]*[)\]]/gi;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(url, signal) {
  const response = await fetch(url, {
    headers: { ...REQUEST_HEADERS, Accept: 'application/json' },
    signal,
  });
  if (!response.ok) return null;
  return response.json();
}

/**
 * Tab titles carry version noise: "Layla (Acoustic)", "Get Lucky (Radio Edit)",
 * "Say it aint so fingerstyle"; artists carry features.
 *
 * @param {string} artist
 * @param {string} title
 */
export function cleanQuery(artist, title) {
  const rawTitle = String(title ?? '');
  const hints = Object.keys(VERSION_MARKERS).filter(
    (key) => key !== 'compilation' && key !== 'single' && VERSION_MARKERS[key].test(rawTitle)
  );

  const cleanTitle = rawTitle
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .replace(/\bfingerstyle\b/gi, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  let cleanArtist = String(artist ?? '')
    .replace(/\s+(ft\.?|feat\.?|featuring)\s.*$/i, '')
    .trim();
  let finalTitle = cleanTitle || rawTitle.trim();

  // User uploads like artist "Unknown", title "Sting - Fields of Gold (Fingerstyle)".
  if (/^(unknown|various( artists)?|n\/?a|-)?$/i.test(cleanArtist)) {
    const split = rawTitle.replace(/\s*[([][^)\]]*[)\]]/g, '').match(/^(.+?)\s+-\s+(.+)$/);
    if (split) {
      cleanArtist = split[1].trim();
      finalTitle = split[2].replace(/\bfingerstyle\b/gi, '').trim();
    } else {
      cleanArtist = '';
    }
  }

  return { artist: cleanArtist, title: finalTitle, hints };
}

/** Never the album a tab belongs to, whatever the tab title says. */
const ALWAYS_REJECT = /\binstrumental\b|\bradio edit\b|\bsingle version\b|\bkaraoke\b/i;

/**
 * "Get Lucky (Instrumental)" for the song "Get Lucky" is a single. A title track
 * album ("Californication") has no brackets and stays.
 */
function isSongNamedSingle(albumName, songTitle) {
  // "Californication (Deluxe Edition)" is still the album.
  const album = String(albumName ?? '').replace(EDITION_QUALIFIER, '');
  if (!/[([]/.test(album)) return false;
  const bare = albumKey(album.replace(/\s*[([].*$/, ''));
  return Boolean(bare) && bare === albumKey(songTitle);
}

/**
 * The hit must be the song itself: searching "Rage Against The Machine Killing
 * in the Name" also returns the band's other tracks, and their albums.
 */
function sameSong(foundTitle, wantedTitle) {
  const found = albumKey(String(foundTitle ?? '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
  const wanted = albumKey(wantedTitle);
  if (!found || !wanted) return false;
  return found === wanted || found.startsWith(`${wanted} `) || wanted.startsWith(`${found} `);
}

function isAllowedRelease(name, hints) {
  const text = String(name ?? '');
  if (ALWAYS_REJECT.test(text)) return false;
  for (const [marker, pattern] of Object.entries(VERSION_MARKERS)) {
    if (!pattern.test(text)) continue;
    if (marker === 'live' && (hints.includes('live') || hints.includes('acoustic'))) continue;
    if (marker === 'acoustic' && hints.includes('acoustic')) continue;
    if (marker === 'remix' && hints.includes('remix')) continue;
    return false;
  }
  return true;
}

const ARTIST_FILLER = new Set(['the', 'and', 'feat', 'ft', 'featuring', 'with']);

function artistWords(value) {
  return String(value ?? '')
    .toLowerCase()
    .split(/[\s&,+/]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]+/gu, ''))
    .filter((word) => word && !ARTIST_FILLER.has(word));
}

/**
 * Whole-word match, one name's words inside the other's:
 * "Bb King" = "B.B. King", "Stevie Ray Vaughan & Double Trouble" ⊇ "Stevie Ray
 * Vaughan", "Daft Punk feat. Pharrell Williams" ⊇ "Daft Punk" — but the band
 * "Blink" is not "blink-182".
 */
function sameArtist(found, wanted) {
  const a = artistWords(found);
  const b = artistWords(wanted);
  if (!a.length || !b.length) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const pool = new Set(longer);
  return shorter.every((word) => pool.has(word));
}

/** Comparable album key: no edition qualifiers, punctuation or case. */
export function albumKey(name) {
  return String(name ?? '')
    .replace(EDITION_QUALIFIER, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * "Periphery II" and "Periphery II: This Time It's Personal" are one album (a
 * subtitle after a colon); "Toto" and "Toto IV", "Dookie" and "Dookie Demos"
 * are not.
 */
function sameAlbum(a, b) {
  const ka = albumKey(a);
  const kb = albumKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;

  const plain = (value) => String(value ?? '').replace(EDITION_QUALIFIER, '').trim().toLowerCase();
  const [short, long] = plain(a).length <= plain(b).length ? [plain(a), plain(b)] : [plain(b), plain(a)];
  return long.startsWith(short) && /^\s*:/.test(long.slice(short.length));
}

function displayName(name) {
  return String(name ?? '')
    .replace(EDITION_QUALIFIER, '')
    .trim()
    .replace(/^\[(.+)\]$/, '$1');
}

async function fromItunes({ artist, title, hints }, signal) {
  const term = encodeURIComponent(`${artist} ${title}`);
  const data = await getJson(
    `https://itunes.apple.com/search?media=music&entity=song&limit=25&term=${term}`,
    signal
  );
  const hit = (data?.results ?? []).find(
    (entry) =>
      sameArtist(entry.artistName, artist) &&
      sameSong(entry.trackName, title) &&
      !entry.collectionArtistName &&
      isAllowedRelease(entry.collectionName, hints) &&
      isAllowedRelease(entry.trackName, hints) &&
      !isSongNamedSingle(entry.collectionName, title)
  );
  if (!hit) return null;

  return {
    source: 'itunes',
    album: displayName(hit.collectionName),
    year: hit.releaseDate ? hit.releaseDate.slice(0, 4) : null,
    cover: hit.artworkUrl100 ? hit.artworkUrl100.replace(/\d+x\d+bb/, '1200x1200bb') : null,
  };
}

async function fromDeezer({ artist, title, hints }, signal) {
  const q = encodeURIComponent(`${artist} ${title}`);
  const data = await getJson(`https://api.deezer.com/search?limit=25&q=${q}`, signal);
  const hit = (data?.data ?? []).find(
    (entry) =>
      sameArtist(entry.artist?.name, artist) &&
      sameSong(entry.title, title) &&
      isAllowedRelease(entry.album?.title, hints) &&
      isAllowedRelease(entry.title, hints) &&
      !isSongNamedSingle(entry.album?.title, title)
  );
  if (!hit) return null;

  return {
    source: 'deezer',
    album: displayName(hit.album.title),
    year: null,
    cover: hit.album.cover_xl || hit.album.cover_big || null,
    deezerAlbumId: hit.album.id,
  };
}

async function fromMusicBrainz({ artist, title, hints }, signal) {
  const wait = lastMusicBrainzCall + MUSICBRAINZ_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastMusicBrainzCall = Date.now();

  const words = (value) => value.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  // Official albums only: popular songs otherwise come back as pages of bootlegs.
  const allowLiveQuery = hints.includes('live') || hints.includes('acoustic');
  const query = encodeURIComponent(
    `recording:(${words(title)}) AND artist:(${words(artist)}) AND status:official AND primarytype:album` +
      (allowLiveQuery ? '' : ' AND NOT secondarytype:live AND NOT secondarytype:compilation')
  );
  const data = await getJson(
    `https://musicbrainz.org/ws/2/recording?fmt=json&limit=25&query=${query}`,
    signal
  );

  const allowLive = hints.includes('live') || hints.includes('acoustic');
  const groups = new Map();
  for (const recording of data?.recordings ?? []) {
    const credited = (recording['artist-credit'] ?? []).map((credit) => credit.name).join(' ');
    if (!sameArtist(credited, artist) || !sameSong(recording.title, title)) continue;

    for (const release of recording.releases ?? []) {
      const group = release['release-group'] ?? {};
      const secondary = group['secondary-types'] ?? [];
      if (group['primary-type'] !== 'Album' || release.status !== 'Official') continue;
      if (secondary.length && !(allowLive && secondary.every((type) => type === 'Live'))) continue;

      const date = release.date || '9999';
      const known = groups.get(group.id);
      if (known) {
        known.releases += 1;
        if (date < known.date) known.date = date;
      } else {
        groups.set(group.id, { id: group.id, title: group.title || release.title, date, releases: 1 });
      }
    }
  }

  // The original album is the earliest one — but only among albums released
  // more than once: one-off promos and bootlegs predate it sometimes, while
  // anniversary editions (their own release groups) always come later.
  const all = [...groups.values()];
  const reissued = all.filter((group) => group.releases >= 2);
  const best = (reissued.length ? reissued : all).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!best) return null;

  return {
    source: 'musicbrainz',
    album: displayName(best.title),
    year: null,
    releaseGroupId: best.id,
    cover: `https://coverartarchive.org/release-group/${best.id}/front-1200`,
  };
}

/** First release year of an album (a search hit's date is often a reissue). */
async function musicBrainzFirstYear(releaseGroupId, signal) {
  const wait = lastMusicBrainzCall + MUSICBRAINZ_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastMusicBrainzCall = Date.now();

  const data = await getJson(
    `https://musicbrainz.org/ws/2/release-group/${releaseGroupId}?fmt=json`,
    signal
  );
  const date = data?.['first-release-date'];
  return /^\d{4}/.test(date || '') ? date.slice(0, 4) : null;
}

/**
 * First release year when MusicBrainz was not among the voters for the album:
 * look the album itself up. iTunes/Deezer dates are often a reissue's
 * ("Unplugged" → 2013 instead of 1992).
 */
async function musicBrainzYearByName(albumName, artist, hints, signal) {
  const bare = String(albumName ?? '').replace(/\s*[([].*?[)\]]/g, '').trim();
  const words = (value) => value.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!words(bare) || !words(artist)) return null;

  const wait = lastMusicBrainzCall + MUSICBRAINZ_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastMusicBrainzCall = Date.now();

  const query = encodeURIComponent(`releasegroup:(${words(bare)}) AND artist:(${words(artist)})`);
  const data = await getJson(
    `https://musicbrainz.org/ws/2/release-group?fmt=json&limit=10&query=${query}`,
    signal
  );

  // Reissues can be release groups of their own; the original is the earliest.
  // Plain albums only: "Dookie Demos" (secondary type Demo) predates "Dookie".
  const dates = (data?.['release-groups'] ?? [])
    .filter((group) => {
      const secondary = group['secondary-types'] ?? [];
      const allowLive = hints.includes('live') || hints.includes('acoustic');
      if (group['primary-type'] !== 'Album') return false;
      if (secondary.length && !(allowLive && secondary.every((type) => type === 'Live'))) return false;
      const credited = (group['artist-credit'] ?? []).map((credit) => credit.name).join(' ');
      return sameArtist(credited, artist) && sameAlbum(group.title, bare);
    })
    .map((group) => group['first-release-date'])
    .filter((date) => /^\d{4}/.test(date || ''))
    .sort();
  return dates.length ? dates[0].slice(0, 4) : null;
}

/**
 * @param {{ artist: string, title: string, signal?: AbortSignal }} params
 * @returns {Promise<{ album: string|null, year: string|null, cover: string|null,
 *   decidedBy: 'agreement'|'priority'|null, candidates: Array<object>, query: object }>}
 */
export async function lookupAlbum({ artist, title, signal }) {
  const query = cleanQuery(artist, title);
  if (!query.artist || !query.title) {
    return { album: null, year: null, cover: null, decidedBy: null, candidates: [], query };
  }

  const settled = await Promise.allSettled([
    fromItunes(query, signal),
    IN_PAGE ? null : fromDeezer(query, signal),
    fromMusicBrainz(query, signal),
  ]);
  const candidates = settled
    .map((result) => (result.status === 'fulfilled' ? result.value : null))
    .filter((candidate) => candidate && candidate.album);

  if (!candidates.length) {
    return { album: null, year: null, cover: null, decidedBy: null, candidates, query };
  }

  // Group candidates naming the same album.
  const groups = [];
  for (const candidate of candidates) {
    const group = groups.find((entry) => entry.members.some((member) => sameAlbum(member.album, candidate.album)));
    if (group) group.members.push(candidate);
    else groups.push({ members: [candidate] });
  }

  const hintPattern = query.hints.length
    ? new RegExp(query.hints.map((hint) => VERSION_MARKERS[hint].source).join('|'), 'i')
    : null;

  const scored = groups.map((group) => {
    const sources = new Set(group.members.map((member) => member.source));
    const matchesHint = hintPattern && group.members.some((member) => hintPattern.test(member.album));
    const priority = Math.max(...group.members.map((member) => SOURCE_PRIORITY[member.source] ?? 0));
    return { ...group, votes: sources.size, score: sources.size * 10 + (matchesHint ? 5 : 0) + priority };
  });
  scored.sort((a, b) => b.score - a.score);
  const winner = scored[0];

  const bySource = (source) => winner.members.find((member) => member.source === source);
  const name = (bySource('musicbrainz') ?? bySource('itunes') ?? bySource('deezer')).album;

  const musicBrainz = bySource('musicbrainz');
  let year = musicBrainz?.releaseGroupId
    ? await musicBrainzFirstYear(musicBrainz.releaseGroupId, signal).catch(() => null)
    : await musicBrainzYearByName(name, query.artist, query.hints, signal).catch(() => null);
  year = year ?? bySource('itunes')?.year ?? null;
  const deezer = bySource('deezer');
  if (!year && deezer?.deezerAlbumId) {
    const album = await getJson(`https://api.deezer.com/album/${deezer.deezerAlbumId}`, signal).catch(() => null);
    year = album?.release_date ? album.release_date.slice(0, 4) : null;
  }

  const cover = bySource('itunes')?.cover ?? deezer?.cover ?? bySource('musicbrainz')?.cover ?? null;

  return {
    album: name,
    year,
    cover,
    decidedBy: winner.votes >= 2 ? 'agreement' : 'priority',
    candidates,
    query,
  };
}

/**
 * @param {string} url
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ bytes: Uint8Array, mime: string } | null>}
 */
export async function downloadCover(url, options = {}) {
  if (!url) return null;
  const response = await fetch(url, {
    headers: REQUEST_HEADERS,
    redirect: 'follow',
    signal: options.signal,
  });
  if (!response.ok) return null;

  const mime = response.headers.get('content-type') || 'image/jpeg';
  if (!mime.startsWith('image/')) return null;
  return { bytes: new Uint8Array(await response.arrayBuffer()), mime };
}
