/** Links to YouTube videos. Pure: runs in Node (tests). */

const VIDEO_ID = /^[\w-]{11}$/;
const HOSTS = ["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"];

/**
 * @param {unknown} link - as people copy it: a watch page, a short link, a Shorts page
 * @returns {string|null} the video's id, null for anything else
 */
export function videoIdOf(link) {
  let url;
  try {
    url = new URL(String(link));
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const path = url.pathname.split("/");
  const id = url.hostname === "youtu.be" ? path[1]
    : !HOSTS.includes(url.hostname) ? ""
      : path[1] === "watch" ? url.searchParams.get("v")
        : path[1] === "shorts" ? path[2] : "";
  return VIDEO_ID.test(id || "") ? id : null;
}

/**
 * The browsers the player may take a YouTube login from. On Windows only Firefox lets another program read it: Chromium
 * browsers lock their cookies and encrypt them for themselves since 2024 (yt-dlp issue 7271), running or closed.
 * @param {string} userAgent - navigator.userAgent
 * @returns {string[]} names of products, not translated; yt-dlp wants them in small letters
 */
export function cookieBrowsers(userAgent) {
  if (/Windows/.test(userAgent)) return ["Firefox"];
  return ["Firefox", "Chrome", "Edge", "Brave", "Opera", "Vivaldi", "Chromium", ...(/Mac OS X/.test(userAgent) ? ["Safari"] : [])];
}

export const videoAddress = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;
