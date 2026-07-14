# Verhub Release Action

把一次 GitHub Release 自动发布到自部署的 [Verhub](https://github.com/IvanHanloth/Verhub) 实例：在指定项目下创建一个版本，带上标题、更新日志、下载链接与发布标记。

版本号、标题、更新日志、发布时间、构建产物都会自动从 GitHub Release 读取——**包括 GitHub 自动生成的 Release Notes**——所以一个最小可用的工作流只需要三个输入，不用手抄任何发布信息。

```yaml
name: Publish to Verhub

on:
  release:
    types: [published]

permissions:
  contents: read # 读取 Release 信息

jobs:
  verhub:
    runs-on: ubuntu-latest
    steps:
      - uses: IvanHanloth/verhub-release@v1
        with:
          base-url: https://verhub.example.com
          api-key: ${{ secrets.VERHUB_API_KEY }}
          project-key: my-app
```

## 推荐的发布流程

把「对外发版」拆成两步，各司其职：

1. **先在 GitHub 发布 Release。** 手写正文，或者直接用 GitHub 的 _Generate release notes_ 自动汇总 PR 与贡献者——两种都行。
2. **再由本 Action 同步到 Verhub。** 它会通过 GitHub REST API 把这个 Release 重新读一遍（标题、正文、prerelease 标记、发布时间、构建产物），然后在 Verhub 里创建对应版本。

```mermaid
flowchart LR
  A[打 tag] --> B[GitHub Release<br/>可用自动生成的 Notes]
  B -->|release: published| C[verhub-release action]
  C -->|读取 Release| D[(GitHub REST API)]
  D --> C
  C -->|创建版本| E[(Verhub 实例)]
```

关键点是 **Action 读的是 API，而不是事件负载**。GitHub 的自动摘要、以及「上一个 job 刚创建完 Release、下一个 job 才发 Verhub」这类链路，事件里拿到的信息可能是空的或过期的；回读 API 拿到的才是 Release 页面上真正显示的内容。这个行为默认开启（`fetch-release: true`），使用默认的 `github.token` 即可，无需额外配置。

因此，你**不需要**在 workflow 里手写 `version` / `title` / `content`。只有当你要覆盖 GitHub 上的内容时才需要显式传入。

### 与「构建产物」串联

典型的完整链路是：构建 → 传 assets 到 Release → 发布到 Verhub。此时把 `include-release-assets: true` 打开，Verhub 版本的下载链接就会直接指向 Release 的构建产物。

```yaml
on:
  release:
    types: [published]

permissions:
  contents: write # 上传构建产物需要写权限

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build

      # 1) 把构建产物挂到刚发布的 Release 上
      - run: gh release upload "${{ github.event.release.tag_name }}" dist/*.exe dist/*.dmg
        env:
          GITHUB_TOKEN: ${{ github.token }}

      # 2) 再同步到 Verhub，下载链接直接复用 Release 的产物
      - uses: IvanHanloth/verhub-release@v1
        with:
          base-url: https://verhub.example.com
          api-key: ${{ secrets.VERHUB_API_KEY }}
          project-key: my-app
          include-release-assets: true
          platforms: windows, mac
```

因为 assets 是在 Release 发布**之后**才上传的，事件负载里的 `assets` 是空的——回读 API 正好解决这个顺序问题。

### 不由 `release` 事件触发时

也可以在别的触发方式下发布某个已存在的 Release：

```yaml
on:
  push:
    tags: ["v*"] # 或 workflow_dispatch

permissions:
  contents: read

jobs:
  verhub:
    runs-on: ubuntu-latest
    steps:
      - uses: IvanHanloth/verhub-release@v1
        with:
          base-url: https://verhub.example.com
          api-key: ${{ secrets.VERHUB_API_KEY }}
          project-key: my-app
          release-tag: latest # 或写死某个 tag，如 v1.2.3
          on-conflict: skip
```

`release-tag` 不填时默认用触发事件的 tag；填 `latest` 则取仓库里最新的一个非草稿 Release（**含预发布**——GitHub 原生的 `/releases/latest` 会跳过 prerelease，这对发 RC 的项目是个坑，所以本 Action 自己按时间取最新的一个）。

## 准备工作

1. 在 Verhub 后台的 **Tokens** 页面创建一个长期 Token（API Key），勾选 `versions:write` 作用域。
2. 把它存进仓库的 Actions Secret，例如 `VERHUB_API_KEY`。
3. 确认目标项目的 `project-key` 已存在于该实例。

> Verhub 的 API Key 只被授权调用「创建版本」接口（`POST /api/v1/admin/projects/{projectKey}/versions`）。列表与更新接口要求管理员 JWT，因此本 Action **只做创建，不做覆盖更新**；重复发布的行为由 `on-conflict` 决定。

## 自动推导的字段

以下字段无需填写，默认全部来自 GitHub Release（经 REST API 回读）：

| 字段                 | 来源                                                            |
| -------------------- | --------------------------------------------------------------- |
| `version`            | Release 的 tag（或 `push` 的 tag），自动去掉前缀 `v`            |
| `comparable-version` | 从 `version` 推导，见下文                                       |
| `title`              | Release 名称                                                    |
| `content`            | Release 正文，含自动生成的 Notes（超过 4096 字符会截断并告警）  |
| `published-at`       | Release 的发布时间                                              |
| `is-preview`         | Release 标记为 prerelease，或版本号带预发布后缀                 |
| `is-latest`          | 非预览版本默认为 `true`，预览版本默认为 `false`                 |
| `download-links`     | Release 的构建产物（需显式开启 `include-release-assets: true`） |

任何一项都可以用同名输入覆盖：显式输入优先于 GitHub Release 的内容。

API 读取失败时（比如没有 `contents: read` 权限、或该 tag 上没有 Release），Action 会打一条 warning 并退回到事件负载里的信息，而不是直接失败。

### 关于 `comparable-version`

Verhub 用「可比较版本号」而不是展示版本号来做排序和更新判定，其格式受限：核心版本号必须是点分数字，预发布通道只接受 `alpha` / `beta` / `rc`，且序号必须点分。

本 Action 会把常见写法归一化：

| tag                        | 推导出的 `comparable-version`   |
| -------------------------- | ------------------------------- |
| `v1.2.3`                   | `1.2.3`                         |
| `1.2.3+build.7`            | `1.2.3`（构建元数据不参与排序） |
| `1.2.3-rc1` / `1.2.3-RC.1` | `1.2.3-rc.1`                    |
| `1.2.3-beta`               | `1.2.3-beta`                    |
| `1.2.3-preview.2`          | `1.2.3-rc.2`                    |

遇到 Verhub 无法排序的通道（如 `1.2.3-next`、`1.2.3-canary.1`）会直接失败并提示你显式传入 `comparable-version`，而不是把一个会被服务端拒绝的请求发出去。

## 输入

必填：

| 输入          | 说明                                                                   |
| ------------- | ---------------------------------------------------------------------- |
| `base-url`    | 实例地址，如 `https://verhub.example.com`；带不带 `/api/v1` 后缀都可以 |
| `api-key`     | 带 `versions:write` 作用域的 API Key，请用 Secret 传入                 |
| `project-key` | 目标项目的 key                                                         |

读取 GitHub Release：

| 输入            | 默认值                | 说明                                                                       |
| --------------- | --------------------- | -------------------------------------------------------------------------- |
| `github-token`  | `${{ github.token }}` | 用于读取 Release；公开仓库无需配置，私有仓库需要 job 具备 `contents: read` |
| `release-tag`   | 触发事件的 tag        | 要发布哪个 Release：具体 tag，或 `latest`（最新非草稿 Release，含预发布）  |
| `fetch-release` | `true`                | 是否回读 GitHub API；设为 `false` 则只用事件负载里的信息                   |

其余可选输入：

| 输入                     | 默认值            | 说明                                                                   |
| ------------------------ | ----------------- | ---------------------------------------------------------------------- |
| `version`                | Release tag       | 展示用版本号，最长 64 字符                                             |
| `comparable-version`     | 由 `version` 推导 | 用于排序与更新规则的版本号                                             |
| `title`                  | Release 名称      | 最长 128 字符                                                          |
| `content`                | Release 正文      | 最长 4096 字符                                                         |
| `download-url`           | —                 | 主下载地址，必须是带协议的绝对 URL                                     |
| `download-links`         | —                 | JSON 数组：`[{"url":"...","name":"...","platform":"..."}]`，最多 32 条 |
| `include-release-assets` | `false`           | 把 Release 的构建产物追加进 `download-links`                           |
| `is-latest`              | `auto`            | `auto` = 非预览版本才置为最新                                          |
| `is-preview`             | `auto`            | `auto` = 依据 prerelease 标记或版本号后缀判断                          |
| `is-milestone`           | `false`           | 标记为里程碑版本                                                       |
| `is-deprecated`          | `false`           | 标记为废弃版本，客户端将被强制更新                                     |
| `platform`               | —                 | 单个平台：`ios`/`android`/`windows`/`mac`/`web`                        |
| `platforms`              | —                 | 逗号分隔的多个平台，最多 8 个                                          |
| `published-at`           | Release 发布时间  | UNIX 秒级时间戳或 ISO-8601 日期                                        |
| `custom-data`            | —                 | 任意 JSON 对象，随版本一并存储                                         |
| `on-conflict`            | `fail`            | 版本已存在时：`fail` 失败，`skip` 跳过（重跑幂等）                     |
| `dry-run`                | `false`           | 只校验输入并打印请求体，不调用 Verhub                                  |
| `timeout-ms`             | `30000`           | 单次请求超时                                                           |
| `max-retries`            | `2`               | 针对超时与 5xx/429 的重试次数                                          |

## 输出

| 输出                 | 说明                                   |
| -------------------- | -------------------------------------- |
| `version-id`         | 新建版本的 ID（跳过或 dry-run 时为空） |
| `version`            | 实际发布的展示版本号                   |
| `comparable-version` | 实际发布的可比较版本号                 |
| `is-preview`         | 是否作为预览版本发布                   |
| `created`            | 是否新建了版本                         |
| `skipped`            | 是否因版本已存在而跳过                 |
| `project-url`        | 项目落地页地址                         |

## 更多示例

### 带构建产物与平台

```yaml
- uses: IvanHanloth/verhub-release@v1
  with:
    base-url: https://verhub.example.com
    api-key: ${{ secrets.VERHUB_API_KEY }}
    project-key: my-app
    include-release-assets: true
    platforms: windows, mac
```

### 手动指定下载链接

```yaml
- uses: IvanHanloth/verhub-release@v1
  with:
    base-url: https://verhub.example.com
    api-key: ${{ secrets.VERHUB_API_KEY }}
    project-key: my-app
    download-url: https://cdn.example.com/my-app/1.2.3/setup.exe
    download-links: |
      [
        { "url": "https://cdn.example.com/my-app/1.2.3/setup.exe", "name": "Windows 安装包", "platform": "windows" },
        { "url": "https://cdn.example.com/my-app/1.2.3/app.dmg",   "name": "macOS 安装包",  "platform": "mac" }
      ]
```

### 打 tag 即发布，且允许重跑

```yaml
on:
  push:
    tags: ["v*"]

jobs:
  verhub:
    runs-on: ubuntu-latest
    steps:
      - uses: IvanHanloth/verhub-release@v1
        with:
          base-url: https://verhub.example.com
          api-key: ${{ secrets.VERHUB_API_KEY }}
          project-key: my-app
          on-conflict: skip
```

`on-conflict: skip` 会先用公开接口 `GET /api/v1/public/{projectKey}/versions/by-version/{version}` 查一次；即使并发抢跑导致服务端返回 409，也会被当作「已发布」而跳过，因此工作流可以安全重跑。

### 里程碑版本 + 自定义数据

```yaml
- uses: IvanHanloth/verhub-release@v1
  with:
    base-url: https://verhub.example.com
    api-key: ${{ secrets.VERHUB_API_KEY }}
    project-key: my-app
    is-milestone: true
    custom-data: '{"channel":"stable","min_os":"win10"}'
```

## 行为与故障排查

- **密钥不会泄露到日志**：`api-key` 启动时即被注册为 mask。
- **重试**：仅对超时与 `408/429/5xx` 重试（指数退避）；`4xx` 立即失败，不会把一个坏请求打十遍。
- **常见错误**：`401` 说明 Key 无效或缺少 `versions:write` 作用域；`404` 说明 `project-key` 或 `base-url` 不对；`409` 说明该版本已存在（改用 `on-conflict: skip`）。
- **先干跑一次**：不确定推导结果时，加 `dry-run: true` 跑一遍，日志里会打印完整请求体。

## 开发

```bash
npm ci
npm run typecheck
npm run test
npm run build      # 产出 dist/，GitHub 实际执行的就是它
npm run all        # 提交前跑这个
```

`dist/` 是构建产物但**必须提交**——GitHub Actions 直接运行 `dist/index.js`，不会安装依赖。CI 会重新构建并比对，`dist/` 与 `src/` 不一致时直接失败。

## 许可证

[Apache-2.0](LICENSE)
