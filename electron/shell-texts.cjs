'use strict'

/**
 * Texts the main process shows itself (dialogs, the menu bar, the right-click menu, errors sent back over IPC),
 * in the editor's language (docs/architecture/localization.md). The renderer owns the translations
 * (`src/locales/<lang>/shell.json`) and sends the current language's `shell` texts on start and on every switch
 * (`shell:set-language`); until then, and for a key it lacks, the English below is used. Keep it equal to
 * `src/locales/en/shell.json` (tools/i18n/check-locales.mjs compares them).
 */
const ENGLISH = {
  closeConfirm: 'Close the editor?',
  closeConfirmDetail: 'Changes since the last save are lost.',
  closeButton: 'Close the editor',
  cancelButton: 'Keep editing',
  crashed: 'The editor stopped working',
  crashedDetail: 'Reason: {reason}. Changes since the last save are lost.',
  reloadButton: 'Reload',
  quitButton: 'Quit',
  menuEdit: 'Edit',
  menuView: 'View',
  menuWindow: 'Window',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select All',
  resetZoom: 'Actual Size',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
  toggleFullScreen: 'Toggle Full Screen',
  toggleDevTools: 'Toggle Developer Tools',
  minimize: 'Minimize',
  closeWindow: 'Close Window',
  songsterrPickAudioTitle: 'Recording for the Songsterr import',
  songsterrAudioFiles: 'Audio',
  songsterrAllFiles: 'All files',
  songsterrReadingMetadata: 'Reading Songsterr metadata',
  songsterrDownloadingNotation: 'Downloading notation: tracks {tracks}',
  songsterrDownloadingNotationCount: 'Downloading notation: {done}/{total}',
  songsterrBuildingGuitarPro: 'Building the Guitar Pro file',
  songsterrConvertingToMp3: 'Converting {file} to mp3',
  songsterrDownloadingAudio: 'Downloading audio from YouTube ({video})',
  songsterrAudioCached: 'audio already downloaded: {file}',
  songsterrUpdatingYtDlp: 'Updating yt-dlp',
  songsterrInstallingYtDlp: 'Downloading yt-dlp',
  songsterrInstallingFfmpeg: 'Downloading FFmpeg',
  songsterrYtDlpStart: 'yt-dlp {video}',
  songsterrYtDlpStartCookies: 'yt-dlp {video} (cookies {browser})',
  songsterrReadingLyrics: 'Reading lyrics',
  songsterrLookingUpAlbum: 'Looking up album and cover',
}

let texts = { ...ENGLISH }
let language = 'en'

/**
 * @param {string} key
 * @param {Record<string, string | number>} [params]  `{name}` placeholders
 */
function shellText(key, params) {
  const template = texts[key] ?? ENGLISH[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}

/** @param {string} code  @param {Record<string, string>} translated */
function setShellTexts(code, translated) {
  language = typeof code === 'string' && code ? code : 'en'
  texts = { ...ENGLISH }
  if (translated && typeof translated === 'object') {
    Object.entries(translated).forEach(([key, value]) => {
      if (typeof value === 'string' && value) texts[key] = value
    })
  }
}

function shellLanguage() {
  return language
}

module.exports = { ENGLISH, shellText, setShellTexts, shellLanguage }
