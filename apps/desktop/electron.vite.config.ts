import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import tailwindcss from "tailwindcss";
import type { Plugin } from "vite";
import preset from "@signtype/core/tailwind-preset";
import { FRAME_ENCODER_SOURCE } from "@signtype/core/frame-encoder";
import { buildStamp } from "./build/build-stamp";
import { HANDS_FILES, HANDS_SOURCE } from "./build/hands";
import { filesNotice, readNotice, thirdPartyNotices } from "./build/notices";
import { contentSecurityPolicy } from "./src/shared/csp";
import { contentType } from "./src/main/appProtocol";
import { brandAtBuild } from "./src/main/builtBrand";

/** Puts the page's Content-Security-Policy in its <meta> tag, strict unless this is the dev server. */
function pageSecurityPolicy(): Plugin {
  let dev = false;
  return {
    name: "signtype-page-csp",
    configResolved(config) {
      dev = config.command === "serve";
    },
    transformIndexHtml: (html) => html.replace("%CSP%", contentSecurityPolicy({ dev })),
  };
}

/**
 * The live session's frame encoder, a worker the page loads from its own files (worker-src 'self'), at
 * /frame-encoder.js: written into the build, and served by the dev server. The panel passes it as encoderUrl.
 */
function frameEncoder(): Plugin {
  return {
    name: "signtype-frame-encoder",
    configureServer(server) {
      server.middlewares.use("/frame-encoder.js", (_req, res) => {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.end(FRAME_ENCODER_SOURCE);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "frame-encoder.js", source: FRAME_ENCODER_SOURCE });
    },
  };
}

/**
 * The hand tracker's files, core's pinned copies (build/hands.ts), at /hands/: written into the build, and served by
 * the dev server. The page passes /hands as the tracker's wasmBaseUrl, and the model's address under it.
 */
function handFiles(): Plugin {
  return {
    name: "signtype-hand-files",
    configureServer(server) {
      server.middlewares.use("/hands", (req, res, next) => {
        const name = HANDS_FILES.find((n) => req.url === `/${n}`);
        if (!name) return next();
        res.setHeader("Content-Type", contentType(name));
        res.end(readFileSync(join(HANDS_SOURCE, name)));
      });
    },
    generateBundle() {
      for (const name of HANDS_FILES) this.emitFile({ type: "asset", fileName: `hands/${name}`, source: readFileSync(join(HANDS_SOURCE, name)) });
    },
  };
}

/**
 * The third-party notices (build/notices.ts): what each of the three builds bundles, the packages packed in
 * node_modules, and the hand tracker's files (core's pinned copies, with MediaPipe's license beside them).
 */
const notices = thirdPartyNotices({
  appDir: resolve("."),
  extra: [
    // The package ships no license file of its own; this is MediaPipe's, from the same version (core's README there).
    filesNotice("MediaPipe: @mediapipe/tasks-vision and the hand tracker's files (packages/core/assets/mediapipe)", "0.10.35", "Apache-2.0", [join(HANDS_SOURCE, "LICENSE")]),
    // The app-in-front helper, packed through extraResources (builder-config.ts), not bundled.
    readNotice(realpathSync(resolve("node_modules/get-windows"))),
  ],
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
});

// Everything but the key listener is a devDependency, so electron-vite bundles it, workspace packages included, and
// the installer ships the build output. uiohook-napi is the one dependency: a native module, left out of the bundle
// and loaded from node_modules (unpacked from the asar, builder-config.ts). `envDir: false`: no .env file is read.
export default defineConfig({
  main: {
    envDir: false,
    // The brand's settings as this build has them, for a packaged app to run with (src/main/builtBrand.ts).
    define: { __STT_BUILT_BRAND__: JSON.stringify(brandAtBuild(process.env)) },
    plugins: [notices()],
    build: { rollupOptions: { input: { index: resolve("src/main/index.ts") } } },
  },
  preload: {
    envDir: false,
    plugins: [notices()],
    build: { rollupOptions: { input: { index: resolve("src/preload/index.ts") } } },
  },
  renderer: {
    envDir: false,
    define: { __STT_BUILD_STAMP__: JSON.stringify(buildStamp({ version: JSON.parse(readFileSync(resolve("package.json"), "utf8")).version })) },
    root: resolve("src/renderer"),
    plugins: [react(), pageSecurityPolicy(), frameEncoder(), handFiles(), notices()],
    // The panels' Tailwind classes, from this app's page and from core's components.
    css: {
      postcss: {
        plugins: [
          tailwindcss({
            presets: [preset],
            content: [resolve("src/renderer/**/*.{ts,tsx,html}"), resolve("../../packages/core/src/**/*.{ts,tsx}")],
          }),
        ],
      },
    },
    build: {
      rollupOptions: {
        input: {
          panel: resolve("src/renderer/panel/index.html"),
          note: resolve("src/renderer/note/index.html"),
          "first-run": resolve("src/renderer/first-run/index.html"),
          settings: resolve("src/renderer/settings/index.html"),
        },
      },
    },
  },
});
