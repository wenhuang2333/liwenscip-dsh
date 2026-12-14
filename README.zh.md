# liwenscip-dsh

为 DeepSeek Harness 提供基于 SCIP 的仓库语义图、IDF-PPR 去噪 RepoMap 与 MoonBit 增量代码智能。

[English](README.md) | 中文

## 概述

`liwenscip-dsh` 将工作区索引为语义图，并向模型提供一组小而精确的导航工具：
受 Token 预算约束的 RepoMap、符号引用、调用链、文件大纲、依赖子图与索引状态。
成功的 `write` / `edit` / `apply_patch` 会增量刷新图谱，无需反复读取仓库即可保持查询准确。

若存在 `.scip` 索引（MoonBit、Rust、TypeScript、Python、Go 等），插件直接读取；
否则对 MoonBit 源码进行内存索引。全部索引与查询均通过随包内置的 MoonBit 内核在进程内完成，
无守护进程、无网络访问、无需外部可执行文件。

## 安装

### 方式一：直接从 GitHub 安装（推荐）

```bash
# 安装最新版本（已内置预构建 lib/ 与 MoonBit ESM 内核，无需审批任何 build script）
dsh plugin --profile web add github:wenhuang2333/liwenscip-dsh

# 或锁定指定发布版本 Tag
dsh plugin --profile web add github:wenhuang2333/liwenscip-dsh#v0.1.0
```

### 方式二：通过 DeepSeek Harness 插件发现页（Discover）搜索下载

1. 在 DeepSeek Harness 中打开 **Plugins → Experimental plugins**，启用 **Custom plugin indexes**。
2. 打开 **Plugins → Discover → Add index source**，填入索引地址：
   ```text
   https://raw.githubusercontent.com/wenhuang2333/liwenscip-dsh/market/index.json
   ```
3. 搜索 **`liwenscip-dsh`** 并点击 **Install** 即可一键下载安装。

### 方式三：本地目录或离线 Tarball

```bash
dsh plugin --profile dev add /path/to/liwenscip-dsh
# 或
pnpm pack && dsh plugin --profile dev add ./liwenscip-dsh-0.1.0.tgz
```

包内 `cordis.patch.yml` 提供 7 个可独立开关的 Cordis 行。
要求 DeepSeek Harness `>=0.2.0 <0.3.0` 与 Node.js `>=20`。

## 工具

| 工具 | 作用 |
| --- | --- |
| `repograph_map` | 以 IDF 去噪的个性化 PageRank 排序、受 Token 预算约束的 RepoMap |
| `repograph_refs` | 定义位置、按文件聚合的引用次数、关联实现 |
| `repograph_call_hierarchy` | 符号的调用方（incoming）或被调方（outgoing） |
| `repograph_outline` | 单个已索引文件的声明列表 |
| `repograph_subgraph` | 文件节点权重与跨文件加权边 |
| `repograph_status` | 索引计数；可选单文件或全仓重建 |

focus 路径均为工作区相对路径。输出受 `max_tokens`、`limit`、`max_nodes`、`depth`
约束；每个工具都返回规范 JSON 值，可供程序化调用直接使用。

## 斜杠命令

- `/repomap [budget] [focus_file...]` —— 以零模型 Token 成本展示 RepoMap。
- `/scip-status` —— 展示后端、epoch、文件/符号计数与已加载 SCIP 来源。
- `/scip-reindex [relative_path]` —— 重建单个文件或整个工作区。

## 增量同步

`liwenscip-dsh/hooks` 监听 `tools/result`。成功的 `write`、`edit`、`apply_patch`
之后，它会提取被修改的 `.mbt` / `.mbti` 路径，并按 `(工作区, 路径)` 防抖调度单文件重建。
它只作用于引擎已加载的工作区，不注入模型上下文，也不开启新回合。

## 配置

```yaml
- id: liwenscip-engine
  name: 'liwenscip-dsh/service'
  config:
    backend: auto
    autoIndexMoonBit: true
    scipIndexPaths:
      - index.scip
      - .liwenscip/index.scip
    defaultMaxTokens: 4096
    maxWorkspaces: 8
    maxIndexedFiles: 2000
    maxFileBytes: 524288
    queryTimeoutMs: 15000
```

其余行：`tools`（`defaultMaxTokens`、`toolTimeoutMs`）、`hooks`（`enabled`、
`debounceMs`、`watchedTools`）、`commands`（`defaultBudget`）、
`prompt`（`order`、`injectRuntimeSummary`）。可选的 `lsp` 行默认关闭。

## 架构

- `liwenscip-dsh/service` 注册 `ctx.repograph`：LRU 工作区会话池、Single-Flight 冷索引、
  串行写操作、路径沙箱与 HMR 安全卸载。
- `src/backends/moonbit-js.ts` 适配内置 ESM 内核；`src/backends/native-cli.ts`
  为可选的原生 CLI 后端。
- `src/tools/`、`src/hooks.ts`、`src/commands.ts`、`src/prompt.ts`、`src/skill.ts`、
  `src/lsp.ts` 为 Cordis 消费方，均可通过各自的子路径导出独立加载。

## Model Experience

### 工具 Schema 与结果

#### What the model sees

模型看到 6 个工具的精确名称、描述与 JSON Schema 参数。成功调用返回紧凑文本：
RepoMap 头部加压缩签名、定义/引用行、缩进调用树、带行范围的大纲、节点/边列表或索引计数。
失败以框架标准错误信封呈现。

#### Token effect

每次请求的 Schema 成本固定且很小（6 个有界定义）。结果成本在源头受控：
RepoMap 受 `max_tokens`（默认 4096）约束，引用受 `limit` 约束，
调用链受 `max_nodes`/`depth` 约束，子图受 `max_nodes` 约束。
目标是比"grep 后整文件读取"更少的调用与更小的读取量。

#### KV Cache effect

工具 Schema 及其顺序在轮次之间保持稳定，请求前缀可复用；工具结果是追加数据，
不会使既有缓存条目失效。

### 系统提示段

#### What the model sees

一段静态文本（order `620`），说明何时调用 `repograph_map`、`repograph_refs`
与 `repograph_call_hierarchy`，以及何时读取文件。

#### Token effect

约 120–160 tokens，在系统前缀中出现一次。

#### KV Cache effect

该段以 `interpolate: false` 注册，不含 epoch、计数、路径或时间戳，
因此提示前缀在轮次之间逐字节一致，不会破坏 Provider 前缀缓存。
可选的 `injectRuntimeSummary` 使用独立的运行时上下文快照，默认关闭。

## Known Limitations and Deferred Work

- **以 MoonBit 源码索引为主。** 直接 AST 索引覆盖 MoonBit（`.mbt` / `.mbti`）；
  其他语言需预生成 `.scip` 索引，未内置各语言索引器。
- **不生成 SCIP。** 插件消费 `.scip` 文件，不会代替你运行 `scip-*` 工具。
- **原生 CLI 后端为可选项**，且未在所有平台验证；仅在配置可用时选用，否则回退到进程内内核。
- **不传播文件删除。** 钩子只重建已存在的 `.mbt` / `.mbti` 编辑；删除文件需要全仓重建。
- **LSP 桥接仅覆盖 4 种操作。** 定义、引用、实现与悬停已映射；诊断、重命名、补全与代码操作不在范围内。
- **索引按进程隔离。** 第二个 DSH 进程维护独立的工作区会话，没有共享的磁盘图层缓存。
