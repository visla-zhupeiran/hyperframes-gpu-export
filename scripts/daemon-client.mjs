#!/usr/bin/env node
/**
 * Minimal persistent daemon client for `cefclient --gpu-export-daemon`.
 *
 * Library usage:
 *   import { GpuExportDaemon } from "./scripts/daemon-client.mjs";
 *   const daemon = new GpuExportDaemon({ workers: 4 });
 *   await daemon.start();
 *   const res = await daemon.exportJob({ html: "/abs/a.html", output: "/abs/a.mp4" });
 *   await daemon.close();
 *
 * CLI batch demo:
 *   node scripts/daemon-client.mjs /abs/a.html:/tmp/a.mp4 /abs/b.html:/tmp/b.mp4
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

export class GpuExportDaemon {
  constructor({
    cefclient = process.env.CEFCLIENT_BIN ||
      path.resolve("cefclient.app/Contents/MacOS/cefclient"),
    workers = 4,
    inheritStderr = false,
  } = {}) {
    this.cefclient = cefclient;
    this.workers = workers;
    this.inheritStderr = inheritStderr;
    this.proc = null;
    this.rl = null;
    this.queue = [];
    this.readyPromise = null;
  }

  async start() {
    if (!fs.existsSync(this.cefclient)) {
      throw new Error(`cefclient binary not found: ${this.cefclient}`);
    }
    this.proc = spawn(
      this.cefclient,
      ["--gpu-export-daemon", `--workers=${this.workers}`],
      { stdio: ["pipe", "pipe", this.inheritStderr ? "inherit" : "pipe"] }
    );
    this.rl = readline.createInterface({ input: this.proc.stdout });

    let resolveReady;
    let rejectReady;
    this.readyPromise = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });

    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.event === "ready") {
        resolveReady(msg);
        return;
      }
      const next = this.queue.shift();
      if (next) {
        if (msg.ok) next.resolve(msg);
        else next.reject(new Error(msg.error || JSON.stringify(msg)));
      }
    });

    this.proc.on("exit", (code, signal) => {
      const err = new Error(`daemon exited unexpectedly (code=${code}, signal=${signal})`);
      rejectReady(err);
      while (this.queue.length > 0) {
        this.queue.shift().reject(err);
      }
    });

    return this.readyPromise;
  }

  exportJob({ html, output, frames, width, height, fps, start, workers }) {
    if (!this.proc) throw new Error("Daemon not started");
    const payload = { html: path.resolve(html), output: path.resolve(output) };
    if (frames !== undefined) payload.frames = frames;
    if (width !== undefined) payload.width = width;
    if (height !== undefined) payload.height = height;
    if (fps !== undefined) payload.fps = fps;
    if (start !== undefined) payload.start = start;
    if (workers !== undefined) payload.workers = workers;

    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.proc.stdin.write(JSON.stringify(payload) + "\n");
    });
  }

  async close() {
    if (!this.proc) return;
    const p = this.proc;
    this.proc = null;
    await new Promise((resolve) => {
      p.once("exit", () => resolve());
      try {
        p.stdin.write(JSON.stringify({ cmd: "quit" }) + "\n");
        p.stdin.end();
      } catch {
        resolve();
      }
    });
  }
}

// Direct CLI execution: pairs of "<htmlPath>:<outputMp4>"
if (import.meta.url === `file://${process.argv[1]}`) {
  const pairs = process.argv.slice(2);
  if (pairs.length === 0) {
    console.error("Usage: node scripts/daemon-client.mjs <html1>:<out1.mp4> [<html2>:<out2.mp4> ...]");
    process.exit(1);
  }
  const daemon = new GpuExportDaemon({ workers: 4, inheritStderr: false });
  const ready = await daemon.start();
  console.log("Daemon ready:", ready);
  try {
    for (const pair of pairs) {
      const idx = pair.lastIndexOf(":");
      if (idx <= 0) throw new Error(`Expected <htmlPath>:<outputMp4>, got: ${pair}`);
      const html = pair.slice(0, idx);
      const output = pair.slice(idx + 1);
      if (fs.existsSync(output)) fs.unlinkSync(output);
      const res = await daemon.exportJob({ html, output });
      console.log("Exported:", res);
    }
  } finally {
    await daemon.close();
  }
}
