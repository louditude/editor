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

export const videoAddress = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;
