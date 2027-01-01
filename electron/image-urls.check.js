// Self-check for public RPC cover URLs (issue #45). Run:
//   node electron/image-urls.check.js
const assert = require("assert");
const Module = require("module");
const { coverUrlFor, publicImageUrl } = require("./image-urls");

const VIDEO_ID = "dQw4w9WgXcQ";

function assertCroppedYouTubeCover(url, videoId, label) {
  assert.ok(typeof url === "string" && url.length > 0, `${label}: expected a URL`);
  const parsed = new URL(url);
  assert.strictEqual(
    `${parsed.origin}${parsed.pathname}`,
    "https://wsrv.nl/",
    `${label}: public resizer must be the host Discord fetches`
  );
  assert.strictEqual(
    parsed.searchParams.get("url"),
    `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    `${label}: must use mqdefault (16:9, no baked bars, always generated)`
  );
  assert.strictEqual(parsed.searchParams.get("w"), "320", `${label}: square width`);
  assert.strictEqual(parsed.searchParams.get("h"), "320", `${label}: square height`);
  assert.strictEqual(parsed.searchParams.get("fit"), "cover", `${label}: center-crop like mini player`);
  // If mqdefault is missing, wsrv redirects to this hqdefault square crop.
  const fallback = parsed.searchParams.get("default");
  assert.ok(fallback, `${label}: hqdefault fallback required`);
  const fallbackUrl = new URL(fallback);
  assert.strictEqual(
    `${fallbackUrl.origin}${fallbackUrl.pathname}`,
    "https://wsrv.nl/",
    `${label}: fallback must also be public`
  );
  assert.strictEqual(
    fallbackUrl.searchParams.get("url"),
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    `${label}: fallback uses always-available hqdefault`
  );
  assert.strictEqual(fallbackUrl.searchParams.get("precrop"), "1", `${label}: fallback pre-crops bars`);
  assert.strictEqual(fallbackUrl.searchParams.get("cy"), "45", `${label}: fallback removes 45px top bar`);
  assert.strictEqual(fallbackUrl.searchParams.get("ch"), "270", `${label}: fallback keeps 270px 16:9 content`);
  assert.ok(!/hqdefault|sddefault|maxresdefault/.test(parsed.searchParams.get("url") || ""), `${label}: must not request letterboxed variants`);
  assert.ok(!/127\.0\.0\.1|localhost/i.test(url), `${label}: must be publicly reachable`);
}

// ---- public cover URL derivation -------------------------------------------
assertCroppedYouTubeCover(
  coverUrlFor({
    id: VIDEO_ID,
    source: "youtube",
    coverUrl: `/api/youtube-thumbnail?id=${VIDEO_ID}&variant=hqdefault.jpg`,
  }),
  VIDEO_ID,
  "relative app thumbnail route"
);

assertCroppedYouTubeCover(
  coverUrlFor({
    id: VIDEO_ID,
    source: "youtubemusic",
    coverUrl: `http://127.0.0.1:3000/api/youtube-thumbnail?id=${VIDEO_ID}&variant=maxresdefault.jpg&w=320`,
  }),
  VIDEO_ID,
  "absolute app thumbnail route (main.js prefixes APP_ORIGIN)"
);

// Direct YouTube thumbnail URLs are rewritten too, so a stored hqdefault URL
// cannot bypass the crop.
for (const direct of [
  `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`,
  `https://i.ytimg.com/vi/${VIDEO_ID}/maxresdefault.jpg`,
  `https://img.youtube.com/vi/${VIDEO_ID}/hqdefault.jpg`,
  `https://i.ytimg.com/vi_webp/${VIDEO_ID}/hqdefault.webp`,
]) {
  assertCroppedYouTubeCover(
    publicImageUrl(direct),
    VIDEO_ID,
    `direct YouTube thumbnail ${direct}`
  );
}

assertCroppedYouTubeCover(
  coverUrlFor({ id: VIDEO_ID, source: "youtube" }),
  VIDEO_ID,
  "YouTube fallback from song.id"
);
assertCroppedYouTubeCover(
  coverUrlFor({ id: VIDEO_ID, source: "youtubemusic", coverUrl: "" }),
  VIDEO_ID,
  "YouTube Music fallback from song.id"
);

// Non-YouTube covers pass through untouched (Erfan: other covers are fine).
assert.strictEqual(
  coverUrlFor({ source: "spotify", coverUrl: "https://i.scdn.co/image/ab67616d0000b273abc" }),
  "https://i.scdn.co/image/ab67616d0000b273abc",
  "Spotify cover stays unchanged"
);
assert.strictEqual(
  coverUrlFor({ source: "soundcloud", coverUrl: "https://i1.sndcdn.com/artworks-abc-t500x500.jpg" }),
  "https://i1.sndcdn.com/artworks-abc-t500x500.jpg",
  "SoundCloud cover stays unchanged"
);
assert.strictEqual(
  publicImageUrl(
    "https://app.local/api/invidious-image?url=" +
      encodeURIComponent("https://yt3.ggpht.com/abc=w544-h544")
  ),
  "https://yt3.ggpht.com/abc=w544-h544",
  "invidious-image route resolves to upstream public URL"
);

// Local-only / missing covers still resolve to null.
assert.strictEqual(coverUrlFor({ source: "spotify", coverUrl: "http://127.0.0.1:3000/cover.jpg" }), null);
assert.strictEqual(coverUrlFor({ source: "spotify", coverUrl: "http://192.168.1.5/cover.jpg" }), null);
assert.strictEqual(coverUrlFor({ source: "youtube", coverUrl: "/api/youtube-thumbnail?variant=hqdefault.jpg", id: "" }), null);
assert.strictEqual(coverUrlFor(null), null);

// ---- payload sent to Discord ------------------------------------------------
// Stub electron + discord-rpc and require the real module, then trigger its
// ready handler so we can inspect the raw SET_ACTIVITY command Discord gets.
const requests = [];
let fakeClient = null;
let readyHandler = null;

class FakeClient {
  constructor(options) {
    this.options = options;
    this.user = { tag: "tester#0001" };
    fakeClient = this;
  }
  on(event, handler) {
    if (event === "ready") readyHandler = handler;
    return this;
  }
  login() {
    return Promise.resolve();
  }
  request(method, payload) {
    requests.push({ method, payload });
    return Promise.resolve();
  }
  clearActivity() {}
}

const originalLoad = Module._load;
process.env.STREAMIFY_DISCORD_CLIENT_ID = "local-self-check";
delete process.env.STREAMIFY_DISCORD_JOIN;
let rpc;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return { app: {} };
  if (request === "discord-rpc") return { Client: FakeClient };
  return originalLoad.call(this, request, parent, isMain);
};
try {
  rpc = require("./discord-rpc");
} catch (error) {
  Module._load = originalLoad;
  throw error;
}
rpc.setBootLog(() => {});

const song = {
  id: VIDEO_ID,
  title: "Never Gonna Give You Up",
  artist: "Rick Astley",
  source: "youtube",
  duration: 213,
  coverUrl: `/api/youtube-thumbnail?id=${VIDEO_ID}&variant=hqdefault.jpg`,
};
rpc.publish(song, { isPlaying: true, position: 12, duration: 213 });
assert.ok(fakeClient, "publish creates the RPC client");
assert.strictEqual(typeof readyHandler, "function", "ready handler registered");
readyHandler();

setImmediate(() => {
  try {
    assert.strictEqual(requests.length, 1, "ready flush sends one SET_ACTIVITY");
    const { method, payload } = requests[0];
    assert.strictEqual(method, "SET_ACTIVITY");
    assert.strictEqual(payload.activity.type, 2, "Listening activity");
    assert.strictEqual(payload.activity.details, song.title);
    assert.strictEqual(payload.activity.state, song.artist);
    assertCroppedYouTubeCover(
      payload.activity.assets.large_image,
      VIDEO_ID,
      "SET_ACTIVITY assets.large_image"
    );
    assert.ok(payload.activity.assets.large_image, "large_image present");
    assert.strictEqual(payload.activity.assets.large_text, song.title);
    rpc.dispose();
    Module._load = originalLoad;
    console.log("image-urls.check.js: all assertions passed");
  } catch (error) {
    rpc.dispose();
    Module._load = originalLoad;
    console.error(error);
    process.exitCode = 1;
  }
});
