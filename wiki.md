# HyperFrames GPU Export 使用手册（Wiki）

> **支持平台**：macOS Apple Silicon（`arm64`：M1 / M2 / M3 / M4 系列）  
> **运行时依赖**：零外部依赖（内置浏览器内核，直接调用 macOS 原生 Metal / VideoToolbox / AVFoundation，**无需安装 FFmpeg 或 Chrome**）  
> **效果与性能对比**：详见 👉 **[BENCHMARK_WIKI.md](./BENCHMARK_WIKI.md)**

---

## 1. 下载与安装（首次执行一次）

从本仓库 [Releases (`v1.0.0`)](https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases/tag/v1.0.0) 下载 `cef-gpu-export-macos-arm64.tar.gz`（约 `225 MB`），解压并移除 macOS 下载隔离属性：

```bash
# 1. 下载发布包
curl -L -o cef-gpu-export-macos-arm64.tar.gz \
  https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases/download/v1.0.0/cef-gpu-export-macos-arm64.tar.gz

# 2. 解压（务必用 tar，原生保留内部符号链接）
tar -xzf cef-gpu-export-macos-arm64.tar.gz

# 3. 移除 macOS Gatekeeper 首次下载隔离属性
xattr -cr cefclient.app
```

> **重要**：必须保留完整的 `cefclient.app` 目录结构（约 `708 MB`，包含内核 Framework 与 4 个 Helper 子进程），**切勿**单独拷贝 `Contents/MacOS/cefclient`。

---

## 2. 方式一：单次 CLI 导出（`--gpu-export`）

```bash
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export <compiled.html> <output.mp4> [frames] [options]
```

### 参数说明

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `<compiled.html>` | 已编译的单文件 HTML 绝对路径 | 必填 |
| `<output.mp4>` | 输出 MP4 路径（若文件已存在会报错保护，请先删除旧文件） | 必填 |
| `[frames]` | 导出总帧数；传 `0` 或省略时按 `ceil(data-duration * fps)` 自动计算 | `0`（自动） |
| `--workers=N` | 并行渲染 Worker 数量（推荐 `4`；8GB 内存机型可用 `2`） | `1` |
| `--width=W` | 显式覆写输出宽度（自动对齐偶数） | 自动读取 `data-width`（默认 `1920`） |
| `--height=H` | 显式覆写输出高度（自动对齐偶数） | 自动读取 `data-height`（默认 `1080`） |
| `--fps=FPS` | 显式覆写输出帧率 | 自动读取 `data-fps`（默认 `30`） |
| `--start=N` | 起始帧索引（适合分段调试或抽帧导出） | `0` |

### 常用示例

```bash
# 全自动探测分辨率 / 帧率 / 总帧数，4 并发导出（最常用）
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /abs/path/to/compiled.html /tmp/output.mp4 0 --workers=4

# 显式指定 1080x1080 @ 60fps，导出前 120 帧
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /abs/path/to/compiled.html /tmp/output-60fps.mp4 120 \
  --width=1080 --height=1080 --fps=60 --workers=4
```

---

## 3. 方式二：常驻 Daemon 模式（`--gpu-export-daemon`，推荐用于服务集成）

单次 CLI 每次启动约需 `~0.86s` 冷启动开销；**常驻 Daemon 模式**启动一次后预热 Worker 池常驻待命，通过 `stdin`/`stdout` 的 **NDJSON**（每行一条 JSON）连续处理多个任务，并且支持**跨分辨率无缝热切换**（如 `1920×1080 → 1080×1080 → 720×720`）。

### 启动与交互示例

```bash
./cefclient.app/Contents/MacOS/cefclient --gpu-export-daemon --workers=4 <<'EOF'
{"html":"/abs/path/to/video_1080p.html","output":"/tmp/out_1080p.mp4"}
{"html":"/abs/path/to/video_square.html","output":"/tmp/out_1080x1080.mp4"}
{"html":"/abs/path/to/video_720.html","output":"/tmp/out_720x720.mp4","fps":60}
{"cmd":"quit"}
EOF
```

### 协议规范

1. **就绪事件**：启动完成后在 `stdout` 输出一行：
   ```json
   {"event":"ready","workers":4}
   ```
2. **任务请求字段（写入 `stdin`，一行一个 JSON）**：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `html` | `string` | 是 | 已编译 HTML 绝对路径 |
| `output` | `string` | 是 | 输出 MP4 绝对路径（不能已存在） |
| `frames` | `number` | 否 | 导出帧数；省略或 `<= 0` 自动按 `data-duration` 计算 |
| `width` / `height` | `number` | 否 | 显式覆写宽高；省略则自动探测并动态调整视口 |
| `fps` | `number` | 否 | 显式覆写帧率；省略则自动探测（默认 `30`） |
| `start` | `number` | 否 | 起始帧索引（默认 `0`） |
| `workers` | `number` | 否 | 本任务使用的并发数（不超过 daemon 启动时的 `--workers`） |
| `cmd` | `string` | 否 | 发送 `{"cmd":"quit"}` 优雅关闭常驻进程 |

3. **任务响应示例（读取 `stdout`）**：
   ```json
   {"ok":true,"width":1920,"height":1080,"fps_target":30,"frames":1185,"audio_clips":13,"workers":4,"render_seconds":4.85,"job_seconds":7.95,"fps":244.58,"output":"/tmp/out_1080p.mp4"}
   ```
   失败时返回：
   ```json
   {"ok":false,"error":"..."}
   ```

---

## 4. 方式三：使用仓库内置的 Node.js 脚本

默认查找当前目录下的 `./cefclient.app/Contents/MacOS/cefclient`，也可通过环境变量 `CEFCLIENT_BIN` 或 `--cefclient=...` 指定路径。

### 4.1 一键导出脚本（`scripts/export-project.mjs`）

支持直接传已编译 HTML，或直接传 HyperFrames 工程目录（若本地装有 `hyperframes` 依赖，会自动编译单文件 HTML 并注入 `<base href>`）：

```bash
node scripts/export-project.mjs /abs/path/to/compiled.html /tmp/out.mp4 --workers=4 --overwrite
```

### 4.2 常驻 Daemon 客户端（`scripts/daemon-client.mjs`）

既可直接命令行批量导出，也可在 Node.js 后端服务中直接 `import` 复用：

```bash
# 命令行批量导出
node scripts/daemon-client.mjs \
  "/abs/path/to/a-compiled.html:/tmp/a.mp4" \
  "/abs/path/to/b-compiled.html:/tmp/b.mp4"
```

```js
import { GpuExportDaemon } from "./scripts/daemon-client.mjs";

const daemon = new GpuExportDaemon({
  cefclient: "/abs/path/to/cefclient.app/Contents/MacOS/cefclient",
  workers: 4,
});
await daemon.start();

const res1 = await daemon.exportJob({ html: "/abs/a.html", output: "/tmp/a.mp4" });
const res2 = await daemon.exportJob({ html: "/abs/b.html", output: "/tmp/b.mp4", fps: 60 });
console.log(res1, res2);

await daemon.close();
```

---

## 5. 输入 HTML 准备规范

1. **单文件编译**：如果工程使用了 HyperFrames 多组件语法（`data-composition-file`、`[data-start][data-duration]` 场景显隐）或 Google Fonts，请先通过 HyperFrames 编译器（`bundleWithLocalizedFonts`）编译为单文件 HTML。
2. **相对资源路径（`<base href>`）**：如果把编译后的 HTML 写到工程目录之外（例如 `/tmp/xxx-compiled.html`），请在 `<head>` 顶部注入：
   ```html
   <base href="file:///你的工程绝对路径/">
   ```
   确保相对路径的图片、字体、`<audio src="assets/xxx.mp3">` 能正确解析。
3. **音频属性支持**：工具会自动采集 DOM 中的 `<audio>` 标签（支持 `src`、`data-start`、`data-duration`、`data-media-start`/`data-trim-start`、`data-volume`、`data-fade-in`、`data-fade-out`、`loop`），由原生 AVFoundation 在内存中混音并与视频单次直出封装。
4. **外链脚本提示**：若页面引用了外部 CDN 脚本（如 `cdn.jsdelivr.net`），工具会自动等待 HyperFrames `hf-after-fonts` 引导完成后再出第 0 帧；为获得最稳定的离线导出速度，建议将外链脚本本地化打包。

---

## 6. 常见问题与平台限制

- **Q：换到另一台 Mac 能用吗？**  
  所有 **Apple Silicon Mac（M1 / M2 / M3 / M4 系列）** 解压后执行一次 `xattr -cr cefclient.app` 即可直接运行，同样能享受 Metal 零拷贝 + VideoToolbox 硬件编码加速；Intel Mac（`x86_64`）与 Linux/Windows 暂不支持直接运行此包。
- **Q：报错 `output already exists`？**  
  `AVAssetWriter` 为防止误覆盖不会直接覆盖已有 MP4，请先删除已有输出文件或更换输出路径（使用 `scripts/export-project.mjs` 时可加 `--overwrite`）。
- **Q：页面内嵌的 `<video src="*.mp4">` 不显示画面？**  
  当前构建未开启 `proprietary_codecs`，浏览器端暂不解码 H.264 `<video>` 标签；`<audio>`（MP3 / M4A / WAV / AAC 等）全部走原生 AVFoundation，完全支持且不受此限制。
- **Q：解压后提示“已损坏”或无法打开？**  
  请确认是按 `tar -xzf` 解压（保留符号链接），并执行了 `xattr -cr cefclient.app` 移除 macOS 下载隔离属性。
