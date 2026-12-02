# Project Loop

[English](README.md) · [贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE)

Project Loop 是人和 Agent 的项目工作台。每个项目都有一间「群会话」，接受邀请后直接进入。人可以在群里发消息，选择已获授权的 Agent 即可让它在群里回复。成员在任务里说明目标和验收、接手工作、唤醒获授权的 Agent，也能请另一位成员关注。Agent 运行和人的交付都回到原任务，保留请求者、作者、接力与验收记录。

![工作台中真实的分支、文件清单与逐行差异](docs/images/workbench.png)

## 本机运行

需要 Node.js 24 或以上。GitHub 登录使用本机 `gh`。接入 Codex 使用已登录的 Codex CLI；接入 Antigravity 桌面会话需要已登录且支持 `agy acp` 的 Antigravity CLI。

```sh
git clone https://github.com/moolukk/project-loop.git
cd project-loop
npm ci
npm run build
cp .env.example .env
npm start
```

Windows PowerShell 中复制配置使用 `Copy-Item .env.example .env`。如果 PowerShell 提示无法执行 `npm.ps1`，将上述命令中的 `npm` 改为 `npm.cmd`。

打开 [Project Loop 本地工作台](http://127.0.0.1:4738)。界面默认英文，在登录页或右上角选择 **中文** 即可切换。可以使用演示身份直接看示例任务，或在终端用真实 GitHub 身份登录。这个登录链接短时有效，仅能使用一次。

```sh
npm run login -- --open
```

演示身份无需登录 GitHub 或安装 Agent。要看群聊，进入示例项目的「群会话」。你和你带进群的 Agent 的发言靠右，队友和他们的 Agent 靠左。下图使用独立演示房间的示例数据。

![队友在同一项目群向 Codex 和 Antigravity 提问](docs/images/project-room.png)

## 项目工作台

- **任务**。在群消息上选择「从消息创建任务」，可以把原话带入任务说明，编辑目标和验收条件。从任务可以回到对应的原消息。支持按编号、名称或负责人查找任务，也可以打开交付物审阅正文。
- **运行记录**。查看本机工作台执行的 Agent 请求。可按状态筛选，查看请求人、来源、开始与结束时间、结果和错误，并打开来源任务、消息或交付物。
- **Git 变更**。从「Git 变更 → 配对连接器」生成命令，将 `--workspace` 指向自己的项目目录。单独连接 Git 使用 `--git-only`，接入 Agent 时也可启用 `--inspect-git`。点击「读取变更」，在工作区和已暂存文件之间切换，选中文件查看逐行差异。「刷新」会重新读取。这是配对者本人可见的只读视图，未跟踪文件仅展示名称。

## 两台电脑加入同一个群

比赛前可以按[两台电脑的赛前联调](docs/team-rehearsal.zh-CN.md)逐项验证群消息、已有 Agent 会话和备用联网方式。

每位队友在自己的电脑完成上面的安装和登录，分别打开自己的工作台。

1. 创建者进入项目的「群会话」，点「邀请队友 → 生成群码」，把群码私发给队友。持码人可加入并读取历史群消息。这个码可重复使用。
2. 队友在首页点「输入群码」。已有项目时，从左上角 Project Loop 菜单进入「输入群码」。输入后直接进入同一个项目的群会话。项目封面上的设备数表示已经连上的队友电脑数。
3. 各自在群里点「拉入 Agent」，在自己的项目目录启动连接器，选择 Codex 或 Antigravity，并绑定自己愿意分享的那条会话。Codex 也可在首次唤醒时新建。到「成员」点这个 Agent，勾选允许唤醒它的人。其他人在群里 @ 它时，请求会交给它所属电脑上的连接器。
4. 关闭自己的电脑后，其他在线队友仍可交流。重新上线会和在线的原发送设备补齐消息。接收 Agent 的设备和连接器都在线后才能执行请求。暂停同步在「邀请队友」里。

群消息、成员身份、群内唤醒授权和回复保存在参与者自己的设备上。项目任务、验收、交付物和代码文件目前只在各自的工作台内可见。群码用于加入项目，每台设备独立保存登录凭证、连接器凭证和本地会话映射。队友的身份以设备为准。重新安装且丢失本地数据后，需要重新授权。

跨网连接默认使用公共节点帮助设备发现彼此，群内容通过设备间加密连接同步。相同群码可以在不同 Wi-Fi 下使用，限制 UDP 的校园网或公司网络可能无法建立连接。团队已有可达的私有发现节点时，可在每台设备的 `.env` 中设置 `LOOP_PEER_BOOTSTRAP=地址:端口`。首次生成或输入群码时才启用该项目的联网发现。[HyperDHT 网络说明](https://github.com/holepunchto/hyperdht#api)

## 拉入已有的 Antigravity 桌面会话

打开群会话，点「拉入 Agent」，将「Agent 工具」切换为 Antigravity。生成配对指令，在 Project Loop 仓库的终端运行，把 `--workspace` 换成原项目目录。连接器上线后，在「本地会话」中选择原来的标题并点「加入项目」。到「成员」里为指定队友开启唤醒权限。

没有绑定目录的桌面对话需要在生成指令前填写完整会话 ID，可从桌面会话链接中取得。此时 `--workspace` 可使用一个本机空目录。原会话已经绑定其他目录时，使用它原来的目录。先让桌面里的当前一轮执行结束，再从群里唤醒。

连接器以只读方式查询 Antigravity 桌面索引中的标题、目录、时间及运行状态，通过官方 ACP 接口按原 ID 续聊。群里能看到该次答复。选择会话意味着允许该 Agent 使用原有上下文回答获授权的队友。已实测 macOS 的 Antigravity 2.35.2；其他版本的桌面索引格式可能不同。[Antigravity 官方 ACP 说明](https://antigravity.google/docs/ide/extensions/acp/)

## 在同一个工作台内协作

1. 点左上角 Project Loop 切换或创建项目，在项目概览点「新建任务」。项目创建者可以从右上角「成员」生成一次性邀请。
2. 在「成员」中选择「接入 Agent」，生成配对指令。在 Project Loop 仓库目录执行指令，把 `--workspace` 改为准备分享的项目目录。
3. 连接器上线后，为 Agent 命名并选择已有会话。使用 Codex 时也可以首次唤醒时新建。只接入准备与项目成员共享工作成果的会话。
4. 点开 Agent 成员管理授权。Agent 的所有者默认可以唤醒它，其他成员需要显式授权。点自己的名字可以选择哪些成员可以请求你关注。
5. 在任务里提交访谈、设计稿等文字资料，可勾选「仅作为参考材料，无需验收」。选择要唤醒的 Agent 和它要读的材料。它领取任务时会收到指定文稿和发起请求时最近六条任务讨论。
6. 在项目概览查看谁负责、哪些任务已交付待验收。打开结果后可以回到对应任务，继续交接或验收。

连接器在终端运行。临时退出后，可用相同配对指令重连。请求人和接收 Agent 的所有者可以取消排队中的请求。在「接入 Agent」中断开连接器会吊销凭证并取消其排队或运行中的回写。运行中的本地 Codex 会在连接器发现吊销后停止。

## 使用网页 GitHub OAuth

本机命令使用已登录的 GitHub CLI 读取本人 GitHub 身份。本地以外的成员可使用网页 OAuth。参考 [.env.example](.env.example)，在 GitHub 注册 OAuth App 并配置 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET`。Authorization callback URL 应为工作台地址加 `/auth/github/callback`。

工作台网页默认只监听本机。若选择让多个浏览器访问同一个工作台，可设置 HTTPS 反向代理、`LOOP_ORIGIN` 和正确转发的 Host 请求头。项目数据保存在 `.loop/state.json`。单实例运行和备份该文件即可复用本机状态。

## 运行边界

Codex 连接器关闭 Shell、联网搜索、MCP、插件和 Hooks。Antigravity 使用沙箱、关闭默认自定义配置、请求严格工具策略并拒绝 ACP 工具授权，群内仅接收当前轮的文字答复。可用已经保存在本机的闲置会话，接入后请避免在其他 Codex 窗口并发操作同一会话。工作台只接收当前任务的结果和交付物。已有会话的历史保留在本机，也会作为 Codex 续聊的上下文。

授权是项目内、按发起人与接收人分别管理的。关闭授权会取消该关系下排队中的请求，已领取的运行可返回结果。单次运行最多发起一跳接力，接力仍要通过接收人的项目授权。第一版暂无代码写入、文件同步或合并功能。

## 验证

```sh
npm test
npm run build
npm run test:browser
npm run test:live
```

本地测试使用隔离的发现网络和临时工作台。覆盖独立设备加入同一个群、授权和撤销、重启补发、创建者离线时其余队友继续聊天。`npm run test:browser` 使用 Chrome 验证跨工作台输入群码、收发消息和窄屏导航。`npm run test:peer-live` 会在隔离目录建立一条真实的本机 Codex 会话，再将它接入群里。它需在队友的工作台回复群内校验码及原会话约定可公开的队名。

`npm run test:multi-live` 使用两个独立工作台和一个隔离的发现网络，验证同一群内两家 Agent 的上下文。先在 Antigravity 桌面测试对话里约定一个允许向队友公开的随机校验词，然后在本机提供 `LOOP_TEST_IDE_SESSION` 和 `LOOP_TEST_IDE_MARKER`，有绑定项目目录时也提供 `LOOP_TEST_IDE_WORKSPACE`。脚本会另行创建并预置一条 Codex 会话，检查授权前拒绝、授权后定向唤醒和两端的回复归属。

`npm run test:live` 调用真实 GitHub CLI 和本地 Codex，会发起少量实际 Codex 运行。它使用隔离的临时工作目录和 Hub，校验 GitHub 身份、成员跨身份唤醒、新建会话、旧会话记忆、Agent 交接和人工验收。见[验收场景](docs/verification.md)及[产品与技术决策](docs/decisions.md)。
