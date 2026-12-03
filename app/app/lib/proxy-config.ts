// The desktop app writes the user's proxy choice to proxy.json inside
// Electron's userData dir and passes the resolved URL to the Next child via
// env (main.js). That env only exists for children main.js spawns: `npm run
// dev` starts `next dev` on its own, so a dev server had no proxy at all and
// ran every server-side fetch direct while the renderer used the proxy — manual
// mode looked like it only applied to the app's UI.
//
// Only `manual` is recoverable from disk: `system` needs Chromium's
// resolveProxy, which main.js already folds into env when it spawns a child.
//
// No static imports: this file is read from both the Node runtime and from
// instrumentation, which must stay clear of node: builtins in the edge graph.
export async function savedManualProxyUrl(): Promise<string> {
  const appData = process.env.APPDATA;
  if (!appData) return "";
  try {
    const { readFile } = (await new Function(
      "return import('node:fs/promises')",
    )()) as typeof import("node:fs/promises");
    const file = `${appData.replace(/[\\/]+$/, "")}/streamify-desktop/proxy.json`;
    const config = JSON.parse(await readFile(file, "utf8")) as {
      mode?: string;
      url?: string;
    };
    return config.mode === "manual" && typeof config.url === "string"
      ? config.url
      : "";
  } catch {
    // No file, no app dir, malformed JSON: nothing to apply.
    return "";
  }
}
