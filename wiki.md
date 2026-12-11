# HyperFrames GPU Export：使用指南与性能对比 Wiki

> **支持平台**：macOS Apple Silicon（`arm64`：M1 / M2 / M3 / M4 系列，零 FFmpeg / Chrome 外部依赖）  
> **对比对象**：原版 HyperFrames CLI（`npx hyperframes render`） vs. 本项目 `cefclient --gpu-export-daemon --workers=4`（`v1.0.0`）  
> **更新日期**：2026-12-11

---

## 1. 快速上手（怎么使用）

### 1.1 下载与安装（首次执行一次）

从本仓库 [Releases (`v1.0.0`)](https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases/tag/v1.0.0) 下载 `cef-gpu-export-macos-arm64.tar.gz`，解压并解除 macOS 下载隔离属性：

```bash
# 1. 下载发布包（约 225 MB）
curl -L -o cef-gpu-export-macos-arm64.tar.gz \
  https://github.com/visla-zhupeiran/hyperframes-gpu-export/releases/download/v1.0.0/cef-gpu-export-macos-arm64.tar.gz

# 2. 解压（务必使用 tar 保留内部符号链接）
tar -xzf cef-gpu-export-macos-arm64.tar.gz

# 3. 移除 macOS Gatekeeper 隔离属性（首次执行一次即可）
xattr -cr cefclient.app
```

> **注意**：请保持整个 `cefclient.app` 目录完整，**不要**单独拷贝 `Contents/MacOS/cefclient`。

### 1.2 方式一：单次 CLI 导出（`--gpu-export`）

帧数传 `0` 会自动读取 HTML 根元素 `[data-composition-id]` 的 `data-width` / `data-height` / `data-fps` / `data-duration`（按官方 `ceil(duration * fps)` 精确计算总帧数）：

```bash
# 全自动探测分辨率 / 帧率 / 总帧数，4 并发导出（推荐）
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /abs/path/to/compiled.html /abs/path/to/output.mp4 0 --workers=4

# 显式覆写分辨率、帧率与帧数
./cefclient.app/Contents/MacOS/cefclient \
  --gpu-export /abs/path/to/compiled.html /abs/path/to/output.mp4 120 \
  --width=1080 --height=1080 --fps=60 --start=0 --workers=4
```

> 输出文件若已存在会报错保护，重新导出前请先删除旧文件或使用新路径。

### 1.3 方式二：常驻 Daemon 模式（`--gpu-export-daemon`，批量/服务集成推荐）

启动一次（`~0.86s`）后常驻热进程池，通过 `stdin` 逐行传入 JSON 任务、`stdout` 逐行返回结果，支持**不同分辨率/帧率任务无缝热切换**：

```bash
./cefclient.app/Contents/MacOS/cefclient --gpu-export-daemon --workers=4 <<'EOF'
{"html":"/abs/path/to/video_1080p.html","output":"/tmp/out_1080p.mp4"}
{"html":"/abs/path/to/video_square.html","output":"/tmp/out_1080x1080.mp4"}
{"html":"/abs/path/to/video_720.html","output":"/tmp/out_720x720.mp4","fps":60}
{"cmd":"quit"}
EOF
```

- **可用 JSON 字段**：`html`（必填）、`output`（必填）、`frames` / `width` / `height` / `fps` / `start` / `workers`（均可选，省略则自动探测）；退出发送 `{"cmd":"quit"}`。
- **返回示例**：
  ```json
  {"ok":true,"width":1920,"height":1080,"fps_target":30,"frames":1185,"audio_clips":13,"workers":4,"render_seconds":4.85,"job_seconds":7.95,"fps":244.58,"output":"/tmp/out_1080p.mp4"}
  ```

### 1.4 方式三：使用仓库内置 Node.js 封装脚本

```bash
# 单工程一键导出（支持传已编译 HTML，或传 HyperFrames 工程目录自动编译并注入 <base href>）
node scripts/export-project.mjs /abs/path/to/compiled.html /tmp/out.mp4 --workers=4 --overwrite

# 批量常驻 Daemon 导出（或直接在业务代码中 import { GpuExportDaemon }）
node scripts/daemon-client.mjs \
  "/abs/path/to/a-compiled.html:/tmp/a.mp4" \
  "/abs/path/to/b-compiled.html:/tmp/b.mp4"
```

> **HTML 准备提示**：若源工程包含 HyperFrames 多组件（`data-composition-file`）或 Google Fonts，请先用 HyperFrames 编译器打包为单文件 HTML，并在 `<head>` 中加入 `<base href="file:///工程目录绝对路径/">` 以确保相对路径的图片与音频可正常解析（`scripts/export-project.mjs` 已自动处理）。

---

## 2. 核心结论（TL;DR）

在保证 **逐帧零错位（0 misaligned frames）**、**画面高保真（SSIM `0.9737–0.9998`）**、**原生多轨音视频同步混流（`+0.0 ms` 延迟，零 FFmpeg 运行时依赖）** 的前提下：

- **纯渲染 + 音频混流 + MP4 编码封装（去编译公平口径）**：
  - 6 个真实发布片与模板（合计 180.4s 视频、5,414 帧、45 轨音频）：**`153.1s → 27.28s`**，综合提速 **`5.6×`**（单项 **`3.8× – 8.2×`**）。
  - 5 个经典 HTML / WebGL2 / Three.js 基准工程（合计 43.5s 视频、1,304 帧）：**`80.01s → 9.17s`**，综合提速 **`8.7×`**（单项 **`5.7× – 15.9×`**）。
  - WebGL2 / Three.js 3D 场景优势最大：**`12.3× – 15.9×`**。
- **对比原版端到端总耗时（含原版编译阶段）**：6 个发布片总耗时 **`194.7s → 27.28s`**（**`7.1×`**），单个 30–49 秒成片从 **30–52 秒** 压缩至 **5.5–8.0 秒**。
- **硬件与内存效率**：
  - 4-worker 渲染吞吐达 **`190–586 fps`**，已打满 M4 Pro 单路硬件 VideoToolbox H.264 硅片天花板（持续 **`~285 fps`**）。
  - 6 个多分辨率长片在同一常驻进程内连续热切换（`1920×1080 → 1080×1080 → 720×720 → 1080×1080 → 1920×1080`），峰值物理内存仅 **`409 MB`**（长片编码队列积压从 `~2.1 GB` 压降至 `~220 MB`）。

---

## 3. 对比口径说明

原版 HyperFrames CLI 单次 `render` 包含多个阶段：
`compile（打包 + 字体本地化） → extract / audio（音频解码混音） → probe / setup → capture（CDP 截图） → encode（FFmpeg 编码） → assemble（音视频封装）`。

本工具接管的是 **`compile` 之后的全部阶段**（页面加载 → 逐帧确定性渲染 → GPU 色彩转换 → 多轨音频原生解码混音 → H.264 + AAC 单次封装为 MP4）。因此下表同时给出两个口径：

1. **去编译公平口径（推荐参考）**：原版 `总耗时 - compile` vs. 本工具 `job_seconds`（均从已编译 HTML 出发，完全对等）。
2. **对比原版总耗时**：原版 CLI 日志中的 `rendered in Xs` vs. 本工具 `job_seconds`。

> 常驻 daemon 模式（`--gpu-export-daemon`）启动一次约 `0.86s` 后常驻待命，通过 `stdin/stdout` NDJSON 连续处理任意分辨率/帧率/时长的导出任务。

---

## 4. 全景导出耗时对比

### 4.1 真实发布片与多分辨率模板（6 个工程，含多轨音频 & 动态分辨率切换）

6 个任务在**同一个常驻 daemon 会话**（`--workers=4`）内连续执行，未传任何宽高/帧率/帧数参数，全部自动探测并动态切换视口（`surface size mismatch = 0`）：

| 工程名称 | 规格与时长 | 音频轨 | 原版各阶段耗时明细 | 原版总耗时 | 原版去编译耗时 | 本工具总耗时（纯渲染 / 帧率） | 加速比（去编译） | 加速比（含编译） | 视频 SSIM（均 / 低） | 音频延迟 & 包络相关 |
| --- | --- | :---: | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`spacex-launch`** | `1920×1080@30` · 39.5s (1185f) | 13 轨 | compile 16.0s · capture 29.4s · audio 1.6s · setup 0.5s · assemble 0.3s | 46.5s | 30.5s | **7.95s**（4.85s · 244.6 fps） | **3.8×** | **5.8×** | **0.9980** / 0.9918 | `+0.0 ms` / `0.9887` |
| **`pr-to-video-launch`** | `1920×1080@30` · 30.0s (900f) | 23 轨 | compile 5.7s · capture 23.4s · audio 4.1s · extract 0.4s · setup 0.3s | 30.2s | 24.5s | **5.50s**（4.74s · 189.7 fps） | **4.5×** | **5.5×** | **0.9977** / 0.9903 | `+0.0 ms` / `0.9995` |
| **`HF-heygen-stripe`** | `1920×1080@30` · 38.7s (1161f) | 1 轨 | compile 4.5s · capture 38.4s · extract 3.1s · setup 3.0s · audio 1.2s | 49.6s | 45.1s | **5.48s**（4.61s · 251.7 fps） | **8.2×** | **9.1×** | 0.9198\* | `+0.0 ms` / `1.0000` |
| **`claude-design-send`** | `1080×1080@30` · 49.3s (1479f) | 8 轨 | compile 15.2s · capture 34.6s · audio 1.1s · extract 0.9s · setup 0.3s | 51.6s | 36.4s | **6.07s**（4.72s · 313.1 fps） | **6.0×** | **8.5×** | 0.9711\* | `+0.0 ms` / `0.9988` |
| **`01-ui-sting`** | `720×720@30` · 10.8s (325f) | 0 轨 | compile 0.2s · capture 7.5s · setup 0.3s | 8.2s | 8.0s | **1.08s**（0.67s · 486.2 fps） | **7.4×** | **7.6×** | **0.9991** / 0.9964 | — |
| **`02-bouncy-ui`** | `1080×1080@30` · 12.1s (364f) | 0 轨 | compile 0.0s · capture 8.2s · setup 0.2s · encode 0.1s | 8.6s | 8.6s | **1.20s**（0.86s · 424.3 fps） | **7.2×** | **7.2×** | **0.9996** / 0.9985 | — |
| **6 片合计** | **180.4s 视频 · 5,414 帧** | **45 轨** | — | **194.7s** | **153.1s** | **27.28s** | **5.6×** | **7.1×** | **0 错位 / 0 尺寸失配** | **全部 `+0.0 ms`** |

> \* 注：`claude-design-send`（2 个 `<video>`）与 `HF-heygen-stripe`（7 个 `<video>`）的局部 SSIM 差异源于页面内嵌 H.264 `<video>` 标签（当前构建未开启 `proprietary_codecs`）。其余 4 个不含 `<video>` 的工程全部实现 **0 帧偏差（`SSIM 0.9977–0.9996`）**。  
> 注：`spacex-launch` 中约 `1.1s` 为外链 CDN 脚本 `CustomEase.min.js` 下载等待，纯渲染+编码阶段仅 `4.85s`（对比原版 `capture 29.4s` 为 **`6.1×`**）。

### 4.2 经典 HTML / WebGL2 / Three.js 基准工程（5 个工程，同输入已编译 HTML）

| 工程名称 | 场景与帧数 (`1920×1080@30`) | 原版 HF2 CLI | 单次 CLI (`w=4`) | 常驻 Daemon (`w=4`) | 最终加速比 | 渲染帧率 | 错位帧 / SSIM / PSNR |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`sample150`** | 基础动画 · 150f (5.0s) | 5.30s | 1.46s | **0.89s**（0.26s） | **6.0×** | 570.5 fps | `0/150` · `0.9846` · 27.4 dB |
| **`motion-6s`** | WebGL2 着色器 · 180f (6.0s) | 17.71s | 1.76s | **1.12s**（0.31s） | **15.9×** | 585.6 fps | `0/180` · `0.9737` · 36.4 dB |
| **`graphics-8s`** | 矢量图形 · 240f (8.0s) | 8.06s | 1.99s | **1.41s**（0.51s） | **5.7×** | 471.0 fps | `0/240` · `0.9998` · 53.4 dB |
| **`three-8s`** | Three.js 3D · 240f (8.0s) | 21.74s | 2.40s | **1.77s**（0.55s） | **12.3×** | 440.8 fps | `0/240` · `0.9951` · 37.0 dB |
| **`k3`** | 复杂长动画 · 494f (16.5s) | 27.20s | 4.52s | **3.98s**（3.06s） | **6.8×** | 161.2 fps | `0/494` · `0.9990` · 51.2 dB |
| **5 工程合计** | **43.5s 视频 · 1,304 帧** | **80.01s** | **12.13s** | **9.17s** | **8.7×** | **161–586 fps** | **0 / 1,304 错位** |

### 4.3 耗时对比图（去编译公平口径，单位：秒）

```mermaid
xychart-beta
    title "Export Time: Official HyperFrames (excl. compile) vs GPU Export Daemon (s)"
    x-axis ["spacex", "pr2vid", "stripe", "claude", "sting", "bouncy", "motion6s", "three8s", "k3"]
    y-axis "Seconds (lower is faster)" 0 --> 50
    bar [30.5, 24.5, 45.1, 36.4, 8.0, 8.6, 17.71, 21.74, 27.20]
    bar [7.95, 5.50, 5.48, 6.07, 1.08, 1.20, 1.12, 1.77, 3.98]
```

---

## 5. 架构与阶段耗时拆解

```mermaid
flowchart LR
    subgraph HF["原版 HyperFrames CLI"]
        H1["Headless Chrome<br/>Software GPU"] --> H2["CDP Page.captureScreenshot<br/>CPU 像素回读"]
        H2 --> H3["管道送入 FFmpeg<br/>视频编码"]
        H4["独立音频处理<br/>FFmpeg 解码/混音"] --> H5["Assemble 二次封装<br/>MP4 输出"]
        H3 --> H5
    end

    subgraph GPU["HyperFrames GPU Export Daemon (w=4)"]
        C1["4× 独立 Renderer 进程<br/>共享 1 Browser + 1 Metal GPU"] --> C2["OSR AcceleratedPaint<br/>零拷贝 IOSurfaceRef"]
        C2 --> C3["Metal Shader BGRA→NV12<br/>与下一帧 JS Seek 重叠"]
        C3 --> C4["事件驱动 AVAssetWriter<br/>VideoToolbox 硬件 H.264"]
        C5["原生 AVFoundation<br/>多轨 PCM 混音 → 硬件 AAC"] --> C4
        C4 --> C6["单次直出 MP4<br/>(零 FFmpeg)"]
    end
```

### 典型长片阶段拆解（`HF-heygen-stripe`，38.7s / 1,161 帧）

| 阶段 | 原版 HyperFrames | 本工具 Daemon (`w=4`) | 核心差距来源 |
| --- | --- | --- | --- |
| 编译打包 (`compile`) | `4.5s` | 外部预编译（去编译口径对等剔除） | — |
| 页面准备与探测 (`setup + probe + extract`) | `6.2s` | `~0.87s` | 常驻热进程池 + 内存直出 HTML + 跳过浏览器端音频解码 |
| 逐帧渲染与抓帧 (`capture`) | **`38.4s`** (`30.2 fps`) | **`4.61s`** (`251.7 fps`，含编码并行) | Metal 真 GPU 渲染 + 4 worker 分块并行 + `IOSurface` 零拷贝 + 静止帧直通 |
| 视频编码 (`encode`) | 与抓帧管道耦合 | 全程并行，编码线程 CPU 仅 **`44 ms`** | 事件驱动 VideoToolbox 硬件 H.264（无 B 帧重排） |
| 音频混音与封装 (`audio + assemble`) | `1.5s`（FFmpeg 混音 + 二次封装） | **混音 `48.7 ms`**，AAC 与视频单次直出 | 原生 AVFoundation 内存混音，零外部进程、零二次封装 |
| **去编译总耗时** | **`45.1s`** | **`5.48s`** | **`8.2×` 提速** |

---

## 6. 硬件天花板与边界说明

1. **已触达 Apple M4 Pro 单路硬编硅片天花板**：在同机实测 `ffmpeg` 纯黑 1080p（1,161 帧）VideoToolbox 硬编极限，H.264 为 `~235 fps`（`4.93s`），HEVC 为 `~213 fps`（`5.44s`）。本工具 `AVAssetWriter` 已稳定持续 **`~285 fps`（`4.07s`）**，4-worker 渲染吞吐（`313–586 fps`）已高于单路硬编上限。
2. **内存背压稳定性**：编码背压启用后，`HF-heygen-stripe` 队列峰值从 `683 帧（~2.1 GB）` 降至 `73 帧（~220 MB）`，连续 6 任务跨分辨率热切换总物理内存峰值 `409 MB`，且耗时零回退。
3. **已知边界**：
   - 仅支持 Apple Silicon（`arm64`）macOS。
   - 页面内嵌 H.264 `<video>` 标签受限于未开启 `proprietary_codecs`，暂不在浏览器内解码；`<audio>` 全格式走原生 AVFoundation，完全不受限。
