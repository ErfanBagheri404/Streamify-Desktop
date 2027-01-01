// Turning an app cover URL into something an EXTERNAL service can fetch.
//
// The renderer stores cover URLs as routes on its own Next server — every
// YouTube cover is `/api/youtube-thumbnail?…` (normalizeYouTubeThumbnailUrl),
// and artist art goes through `/api/invidious-image?url=…`. That is correct
// for us: the app fetches its own bytes, no CORS, resizing, upstream fallback.
//
// It is wrong for anything that fetches the image itself over the public
// internet. Discord is the case we hit: SET_ACTIVITY hands `assets.large_image`
// to Discord's servers, which cannot reach 127.0.0.1, so the asset silently
// fails to resolve and the card falls back to the application icon — which is
// exactly why a YouTube card showed the Streamify logo where Spotify's
// i.scdn.co URL showed cover art.
//
// So: rewrite our own image routes back to the public origin they stand for,
// and drop anything else that is only reachable on this machine. YouTube
// thumbnails need one extra step: the always-available hqdefault is 4:3 with
// baked black bars around the 16:9 frame, while the mini player shows a clean
// square object-cover crop. Send Discord a square-cropped public thumbnail so
// the card matches the mini player instead of showing letterbox bars.

// 10/8, 172.16/12 and 192.168/16 ranges plus loopback, since a local URL that
// only this machine can resolve is useless to an external fetcher.
const LOCAL_HOST_RE =
  /^(localhost|127\.(?:\d{1,3}\.){2}\d{1,3}|10\.(?:\d{1,3}\.){3}\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|::1)$/i;

const WSRV_BASE = "https://wsrv.nl/";
const YOUTUBE_THUMBNAIL_SIZE = 320;
const YOUTUBE_HOST_RE = /(^|\.)(ytimg\.com|youtube\.com)$/i;

function isLocalHost(hostname) {
  return LOCAL_HOST_RE.test(String(hostname || "").replace(/^\[|\]$/g, ""));
}

// Mirrors the shape in app/app/lib/youtube-thumbnails.ts. Main is plain JS and
// cannot import the renderer's TS module.
//
// Always mqdefault, deliberately, rather than the variant in the URL:
// maxresdefault/sddefault 404 on some videos (the app's proxy walks a fallback
// chain, but Discord fetches this URL directly and has no fallback), and
// hqdefault is 4:3 with black letterbox bars on widescreen videos. mqdefault is
// 320x180, generated for every video, and already 16:9 without the baked bars.
// Center-crop it to a square via wsrv.nl — the same crop the mini player gets
// from `object-fit: cover` — so Discord shows a clean, full-bleed cover.
// wsrv.nl is the same image proxy `/api/youtube-thumbnail` already calls for
// every in-app YouTube cover, so this adds no new network dependency.
//
// If mqdefault is ever missing, wsrv's `default` redirect falls back to
// hqdefault (the one variant every video definitely has): pre-crop its 45px
// letterbox bars to the 480x270 content area, then square-crop.
function publicYouTubeCoverUrl(videoId) {
  const id = String(videoId || "").trim();
  if (!id) return null;
  const encodedId = encodeURIComponent(id);
  const size = String(YOUTUBE_THUMBNAIL_SIZE);
  const mqSource = `https://i.ytimg.com/vi/${encodedId}/mqdefault.jpg`;
  const hqFallback = new URLSearchParams({
    url: `https://i.ytimg.com/vi/${encodedId}/hqdefault.jpg`,
    precrop: "1",
    cx: "0",
    cy: "45",
    cw: "480",
    ch: "270",
    w: size,
    h: size,
    fit: "cover",
  }).toString();
  const params = new URLSearchParams({
    url: mqSource,
    w: size,
    h: size,
    fit: "cover",
    default: `${WSRV_BASE}?${hqFallback}`,
  });
  return `${WSRV_BASE}?${params.toString()}`;
}

function youTubeImageUrl(params) {
  const videoId = (params.get("id") || "").trim();
  if (!videoId) return null;
  return publicYouTubeCoverUrl(videoId);
}

// A stored cover can also be a direct YouTube thumbnail URL rather than the
// app's `/api/youtube-thumbnail` route; rewrite it through the same crop so
// those covers cannot reintroduce the bars.
function youTubeIdFromThumbnailUrl(url) {
  if (!YOUTUBE_HOST_RE.test(url.hostname)) return "";
  const match = url.pathname.match(/^\/vi(?:_webp)?\/([^/]+)\//);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

// Accept only a publicly resolvable http(s) URL.
function publicHttpOrNull(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    return isLocalHost(parsed.hostname) ? null : parsed.toString();
  } catch {
    return null;
  }
}

function publicImageUrl(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;

  let url;
  try {
    // Root-relative ("/api/…") is by definition served by this app, so base it
    // somewhere local and let the path matching below resolve it.
    url = new URL(raw, "http://127.0.0.1");
  } catch {
    return publicHttpOrNull(raw);
  }

  if (url.pathname === "/api/youtube-thumbnail") {
    return youTubeImageUrl(url.searchParams);
  }
  if (url.pathname === "/api/invidious-image") {
    return publicHttpOrNull(url.searchParams.get("url"));
  }
  const youtubeId = youTubeIdFromThumbnailUrl(url);
  if (youtubeId) return publicYouTubeCoverUrl(youtubeId);
  return publicHttpOrNull(url.toString());
}

// The cover an external service should fetch for a track.
function coverUrlFor(song) {
  const direct = publicImageUrl(song && song.coverUrl);
  if (direct) return direct;
  // A YouTube track with no usable cover still carries a video id, which is
  // enough for the public thumbnail — that is how the player bar gets its art.
  if (song && /^youtube/i.test(String(song.source || "")) && song.id) {
    return publicYouTubeCoverUrl(song.id);
  }
  return null;
}

module.exports = {
  coverUrlFor,
  publicImageUrl,
  publicHttpOrNull,
  youTubeImageUrl,
  isLocalHost,
};
