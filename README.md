# Project Loop

Project Loop 是人和 Agent 的项目工作台。每个项目都有一间「群会话」，接受邀请后直接进入。人可以在群里发消息，选择已获授权的 Agent 即可让它在群里回复。成员在任务里说明目标和验收、接手工作、唤醒获授权的 Agent，也能请另一位成员关注。Codex 运行和人的交付都回到原任务，保留请求者、作者、接力与验收记录。

## 本机运行

需要 Node.js 24 或以上。使用真实 GitHub 身份和 Codex 前，先在本机用 `gh auth status` 和 `codex login status` 查看登录状态。

```sh
npm ci
npm run build
LOOP_DEMO=1 LOOP_LOCAL_GITHUB=1 npm start
```

打开 [Project Loop 本地工作台](http://127.0.0.1:4738)。可以使用演示身份直接看示例任务，或在终端用真实 GitHub 身份登录。这个登录链接短时有效，仅能使用一次。

```sh
npm run login -- --open
```

## 试一次协作

1. 点左上角 Project Loop 切换或创建项目，在项目概览点「新建任务」。项目创建者可以从右上角「成员」生成一次性邀请。
2. 在「成员」中选择「接入 Agent」，生成配对指令。在 Project Loop 仓库目录执行指令，把 `--workspace` 改为准备分享的项目目录。
3. 连接器上线后，为 Agent 命名并选择已有 Codex 会话，或首次唤醒时新建。只接入准备与项目成员共享工作成果的会话。
4. 点开 Agent 成员管理授权。Agent 的所有者默认可以唤醒它，其他成员需要显式授权。点自己的名字可以选择哪些成员可以请求你关注。
5. 在任务里提交访谈、设计稿等文字资料，可勾选「仅作为参考材料，无需验收」。选择要唤醒的 Agent 和它要读的材料。它领取任务时会收到指定文稿和发起请求时最近六条任务讨论。
6. 在项目概览查看谁负责、哪些任务已交付待验收。打开结果后可以回到对应任务，继续交接或验收。

连接器在终端运行。临时退出后，可用相同配对指令重连。请求人和接收 Agent 的所有者可以取消排队中的请求。在「接入 Agent」中断开连接器会吊销凭证并取消其排队或运行中的回写。运行中的本地 Codex 会在连接器发现吊销后停止。

## 使用网页 GitHub OAuth

本机命令使用已登录的 GitHub CLI 读取本人 GitHub 身份。本地以外的成员可使用网页 OAuth。参考 [.env.example](.env.example)，在 GitHub 注册 OAuth App 并配置 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET`。Authorization callback URL 应为工作台地址加 `/auth/github/callback`。

工作台默认只监听本机。多设备使用需要带 HTTPS 的反向代理、`LOOP_ORIGIN` 和正确转发的 Host 请求头。项目数据保存在 `.loop/state.json`。单实例运行和备份该文件即可复用本机状态。

## 运行边界

第一版接入真实 Codex 会话并回写结构化文本产物。连接器关闭 Shell、联网搜索、MCP、插件和 Hooks。可用已经保存在本机的闲置会话，接入后请避免在其他 Codex 窗口并发操作同一会话。工作台只接收当前任务的结果和交付物。已有会话的历史保留在本机，也会作为 Codex 续聊的上下文。

授权是项目内、按发起人与接收人分别管理的。关闭授权会取消该关系下排队中的请求，已领取的运行可返回结果。单次运行最多发起一跳接力，接力仍要通过接收人的项目授权。第一版暂无代码写入、文件同步或合并功能。

## 验证

```sh
npm test
npm run build
npm run test:browser
npm run test:live
```

`npm run test:browser` 用本机 Chrome 打开两个独立的浏览器会话，验证两位成员协作和窄屏导航。

`npm run test:live` 调用真实 GitHub CLI 和本地 Codex，会发起少量实际 Codex 运行。它使用隔离的临时工作目录和 Hub，校验 GitHub 身份、成员跨身份唤醒、新建会话、旧会话记忆、Agent 交接和人工验收。见[验收场景](docs/verification.md)及[产品与技术决策](docs/decisions.md)。
