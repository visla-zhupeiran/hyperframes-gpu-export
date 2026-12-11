#!/usr/bin/env node
/**
 * One-command helper to export a compiled HTML file (or HyperFrames project dir)
 * using cefclient --gpu-export.
 *
 * Usage:
 *   node scripts/export-project.mjs <input.html | projectDir> <output.mp4> [options]
 *
 * Options:
 *   --cefclient=/path/to/cefclient   Path to cefclient binary (or env CEFCLIENT_BIN)
 *   --workers=4                      Parallel renderer workers (default: 4)
 *   --frames=0                       Frame count (0 = auto-detect from data-duration)
 *   --width=0                        Override width (0 = auto-detect)
 *   --height=0                       Override height (0 = auto-detect)
 *   --fps=0                          Override fps (0 = auto-detect)
 *   --start=0                        Start frame index (default: 0)
 *   --overwrite                      Remove existing output.mp4 before exporting
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

function parseArgs(argv) {
  const positional = [];
  const flags = {
    cefclient:
      process.env.CEFCLIENT_BIN ||
      path.resolve("cefclient.app/Contents/MacOS/cefclient"),
    workers: 4,
    frames: 0,
    width: 0,
    height: 0,
    fps: 0,
    start: 0,
    overwrite: false,
  };
  for (const arg of argv) {
    if (arg === "--overwrite") {
      flags.overwrite = true;
    } else if (arg.startsWith("--")) {
      const [k, v = ""] = arg.slice(2).split("=");
      if (k in flags) {
        flags[k] = typeof flags[k] === "number" ? Number(v) : v;
      } else {
        throw new Error(`Unknown option: ${arg}`);
      }
    } else {
      positional.push(arg);
    }
  }
  if (positional.length < 2) {
    console.error(
      "Usage: node scripts/export-project.mjs <input.html | projectDir> <output.mp4> [--workers=4] [--frames=0] [--width=0] [--height=0] [--fps=0] [--start=0] [--overwrite] [--cefclient=...]"
    );
    process.exit(1);
  }
  return { input: path.resolve(positional[0]), output: path.resolve(positional[1]), flags };
}

async function prepareHtml(inputPath) {
  const stat = fs.statSync(inputPath);
  if (stat.isFile()) {
    return { htmlPath: inputPath, cleanup: () => {} };
  }
  // Project directory: try compiling with installed `hyperframes` package if available
  const indexHtml = path.join(inputPath, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`index.html not found in project directory: ${inputPath}`);
  }
  let bundleFn = null;
  try {
    const hf = await import("hyperframes");
    bundleFn = hf.bundleWithLocalizedFonts || hf.bundleToSingleHtml || null;
  } catch {
    // Fall back to direct index.html if hyperframes is not installed locally
  }
  if (!bundleFn) {
    console.warn(
      "[warn] `hyperframes` package not found in node_modules; exporting index.html directly. For multi-component compositions or Google Fonts, pre-compile with HyperFrames first."
    );
    return { htmlPath: indexHtml, cleanup: () => {} };
  }
  const bundled = await bundleFn(inputPath);
  let html = typeof bundled === "string" ? bundled : bundled.html || bundled.content;
  const dirHref = `file://${inputPath.endsWith("/") ? inputPath : inputPath + "/"}`;
  const baseTag = `<base href="${dirHref}">`;
  if (!/<base\s/i.test(html)) {
    html = /<head[^>]*>/i.test(html)
      ? html.replace(/<head([^>]*)>/i, `<head$1>\n${baseTag}`)
      : `${baseTag}\n${html}`;
  }
  const tmpFile = path.join(
    os.tmpdir(),
    `hf-gpu-export-${Date.now()}-${Math.random().toString(16).slice(2)}.html`
  );
  fs.writeFileSync(tmpFile, html, "utf8");
  return {
    htmlPath: tmpFile,
    cleanup: () => {
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
    },
  };
}

async function main() {
  const { input, output, flags } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(flags.cefclient)) {
    console.error(`cefclient binary not found: ${flags.cefclient}`);
    console.error("Set CEFCLIENT_BIN or pass --cefclient=/path/to/cefclient.app/Contents/MacOS/cefclient");
    process.exit(1);
  }
  if (flags.overwrite && fs.existsSync(output)) {
    fs.unlinkSync(output);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const { htmlPath, cleanup } = await prepareHtml(input);
  try {
    const args = [
      "--gpu-export",
      htmlPath,
      output,
      String(flags.frames),
      `--workers=${flags.workers}`,
    ];
    if (flags.width > 0) args.push(`--width=${flags.width}`);
    if (flags.height > 0) args.push(`--height=${flags.height}`);
    if (flags.fps > 0) args.push(`--fps=${flags.fps}`);
    if (flags.start > 0) args.push(`--start=${flags.start}`);

    const res = spawnSync(flags.cefclient, args, { stdio: "inherit" });
    process.exit(res.status ?? 1);
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
