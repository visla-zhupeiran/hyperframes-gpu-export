# HyperFrames GPU Export (`macOS arm64`)

高性能 macOS Apple Silicon 离线视频导出工具，面向 [HyperFrames](https://hyperframes.studio) 工程。通过 GPU 硬件合成、零拷贝 `IOSurface`、Metal `BGRA→NV12`、事件驱动 VideoToolbox 硬件 H.264 编码与原生 AVFoundation 多轨音频混流（**零 FFmpeg 运行时依赖**），在保持**逐帧对齐**与 **`+0.0 ms` 音画同步** 的前提下，相比原版 HyperFrames CLI 导出速度提升 **`3.8× – 15.9×`**。

完整使用手册见 👉 **[wiki.md](./wiki.md)** · 详细效果与性能对比见 👉 **[BENCHMARK_WIKI.md](./BENCHMARK_WIKI.md)**。

---

## 核心特性

- **极速硬件管线**：单进程多 Worker 分块并行渲染（`--workers=N`），4-worker 渲染达 `190–586 fps`，硬件 H.264 持续吞吐 `~285 fps`（触达 M4 Pro 单路硅片上限）。
- **常驻热进程池（Daemon 模式）**：`--gpu-export-daemon` 预热 Worker 池，通过 `stdin`/`stdout` NDJSON 连续接收任务，消除重复冷启动开销。
- **动态多规格热切换**：自动解析 `[data-composition-id]` 的 `data-width` / `data-height` / `data-fps` / `data-duration`（按 `ceil(duration * fps)` 精确对齐官方总帧数），常驻进程内跨分辨率切换（如 `1920×1080 → 1080×1080 → 720×720`）零错帧、零尺寸失配。
- **原生多轨音频混流**：内置 AVFoundation 内存解码混音 + 硬件 AAC（192 kbps）与 H.264 单次直出 MP4，支持多轨时间偏移、裁剪、音量、淡入淡出与循环，实测 23 轨混音仅 `~160–230 ms`，音画延迟 `+0.0 ms`。
- **低内存背压控制**：按编码完成进度动态背压限流，多长片连续导出全进程峰值物理内存约 `410 MB`。

---

## 系统要求

- **操作系统**：macOS（Apple Silicon `arm64`：M1 / M2 / M3 / M4 系列）
- **运行时依赖**：无（内置完整浏览器内核，直接调用 macOS 原生 Metal / VideoToolbox / AVFoundation，**无需安装 FFmpeg 或 Chrome**）

---

## 快速安装

从本仓库的 [Releases 页面](https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases) 下载 `cef-gpu-export-macos-arm64.tar.gz`，解压并移除 macOS 首次下载隔离属性：

```bash
# 1. 下载（或从 Releases 页面手动下载）
curl -L -o cef-gpu-export-macos-arm64.tar.gz \
  https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases/download/v1.0.0/cef-gpu-export-macos-arm64.tar.gz

# 2. 解压（务必用 tar 保留 Framework 内部符号链接）
tar -xzf cef-gpu-export-macos-arm64.tar.gz

# 3. 解除 macOS Gatekeeper 隔离属性（首次执行一次即可）
xattr -cr cefclient.app
```

> **重要**：请保留完整的 `cefclient.app` 目录结构，切勿单独拷贝 `Contents/MacOS/cefclient`。

---

## 使用方式

### 1. 单次 CLI 导出（`--gpu-export`）

```bash
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export <compiled.html> <output.mp4> [frames] [options]
```

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `<compiled.html>` | 已编译的单文件 HTML 路径（见下方编译说明） | 必填 |
| `<output.mp4>` | 输出 MP4 路径（若文件已存在会报错保护，请先删除或使用新路径） | 必填 |
| `[frames]` | 导出帧数；传 `0` 或省略时根据 `data-duration` × `fps` 自动计算 | `0`（自动） |
| `--workers=N` | 并行渲染 Worker 数量（推荐 `4`） | `1` |
| `--width=W` | 显式覆写输出宽度（偶数） | 自动读取 `data-width`（默认 `1920`） |
| `--height=H` | 显式覆写输出高度（偶数） | 自动读取 `data-height`（默认 `1080`） |
| `--fps=FPS` | 显式覆写帧率 | 自动读取 `data-fps`（默认 `30`） |
| `--start=N` | 起始帧索引 | `0` |

示例：

```bash
# 全自动探测分辨率 / 帧率 / 总帧数，4 并发导出
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /tmp/project-compiled.html /tmp/output.mp4 0 --workers=4

# 显式指定 640x640 @ 60fps，导出前 120 帧
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /tmp/project-compiled.html /tmp/output-60fps.mp4 120 \
  --width=640 --height=640 --fps=60 --workers=4
```

### 2. 常驻 Daemon 模式（`--gpu-export-daemon`，推荐用于服务集成）

启动常驻进程后，工具在 `stdout` 输出一行 `{"event":"ready","workers":4}`，随后每向 `stdin` 写入一行 JSON 任务，即在 `stdout` 返回一行 JSON 结果：

```bash
./cefclient.app/Contents/MacOS/cefclient --gpu-export-daemon --workers=4 <<'EOF'
{"html":"/tmp/video_1080p.html","output":"/tmp/out_1080p.mp4"}
{"html":"/tmp/video_square.html","output":"/tmp/out_1080x1080.mp4"}
{"html":"/tmp/video_720.html","output":"/tmp/out_720x720.mp4","fps":60}
{"cmd":"quit"}
EOF
```

#### 请求字段（每行一条 JSON）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `html` | `string` | 必填。已编译 HTML 绝对路径 |
| `output` | `string` | 必填。输出 MP4 绝对路径 |
| `frames` | `number` | 可选。导出帧数；省略或 `<= 0` 自动按 `data-duration` 计算 |
| `width` / `height` | `number` | 可选。覆写分辨率；省略则自动探测并动态调整视口 |
| `fps` | `number` | 可选。覆写帧率；省略则自动探测（默认 `30`） |
| `start` | `number` | 可选。起始帧号（默认 `0`） |
| `workers` | `number` | 可选。本次任务使用的并发数（不超过启动时 `--workers`） |
| `cmd` | `string` | 发送 `{"cmd":"quit"}` 优雅退出 daemon |

#### 响应示例

```json
{"ok":true,"width":1920,"height":1080,"fps_target":30,"frames":1185,"audio_clips":13,"workers":4,"render_seconds":4.85,"job_seconds":7.95,"fps":244.58,"output":"/tmp/out_1080p.mp4"}
```

### 3. 使用仓库内置的 Node.js 封装脚本

- **单工程一键导出**（支持直接传入已编译 HTML，或传入 HyperFrames 工程目录自动调用本地 `hyperframes` 编译并注入 `<base href>`）：
  ```bash
  node scripts/export-project.mjs /path/to/compiled.html /tmp/out.mp4 --workers=4
  ```
- **常驻 Daemon Node.js 客户端**：参考 [`scripts/daemon-client.mjs`](./scripts/daemon-client.mjs)，可直接 `import { GpuExportDaemon }` 接入后端渲染服务。

---

## HyperFrames 工程 HTML 准备说明

如果原工程使用 HyperFrames 多组件语法（`data-composition-file` / `[data-start][data-duration]`）或 Google Fonts，建议先通过 HyperFrames 编译器打包为单文件 HTML，并在 `<head>` 顶部注入 `<base href="file:///工程目录绝对路径/">`（保证相对路径的图片、字体、音频资源正确解析）。

[`scripts/export-project.mjs`](./scripts/export-project.mjs) 已内置该处理流程。

---

## 性能对比速览

在 Apple M4 Pro 上与原版 HyperFrames CLI 实测对比（详见 [BENCHMARK_WIKI.md](./BENCHMARK_WIKI.md)）：

| 测试集合 | 原版 HyperFrames（去编译公平口径） | 原版 HyperFrames（含编译总耗时） | 本工具 Daemon (`w=4`) | 综合加速比 |
| --- | :---: | :---: | :---: | :---: |
| **6 个真实发布片 & 多分辨率模板**（180.4s / 5,414 帧 / 45 轨音频） | `153.1s` | `194.7s` | **`27.28s`** | **5.6×**（去编译）/ **7.1×**（含编译） |
| **5 个经典 HTML / WebGL2 / Three.js 工程**（43.5s / 1,304 帧） | `80.01s` | —（同输入 HTML） | **`9.17s`** | **8.7×**（单项最高 **`15.9×`**） |

---

## 已知边界

1. **架构支持**：当前发布包仅支持 **Apple Silicon（`arm64`）**，不支持 Intel Mac。
2. **页面内嵌 H.264 `<video>` 标签**：当前 Chromium 构建未启用 `proprietary_codecs`，DOM 中的 H.264 `<video src="*.mp4">` 暂不支持在浏览器内解码；`<audio>`（MP3 / M4A / WAV / AAC 等）已完全由 macOS 原生 AVFoundation 解码混流，不受此限制。
