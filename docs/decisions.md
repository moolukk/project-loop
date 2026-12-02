# 产品与技术决策

## 第一版体验

1. 用 GitHub 登录，创建项目并邀请另一位成员。
2. 项目成员配对自己的本地连接器，为 Agent 命名，绑定本地会话或为它创建会话。
3. 在任务里明确目标和验收要求。成员可以唤醒获得授权的 Agent，或请求获得授权的人关注。
4. 项目持续记录请求人、执行者、运行结果和待审阅产物。人可以对产物做验收，再把任务往前推。

## 参考实现

- [T3 Code 的 Codex Adapter](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts) 将平台编排与 Codex App Server 隔离。Project Loop 同样通过结构化协议管理会话和轮次，并把本地运行与共享项目分开。
- 暂把提到的 Orch 识别为 [proboscis/orch](https://github.com/proboscis/orch)。其 Issue、Run、Event 模型支持同一任务的多次执行及追踪。Project Loop 用任务、运行记录、活动和交付物表达类似关系，并增加人的参与及验收。
- [Codex App Server](https://learn.chatgpt.com/docs/app-server) 提供列举、创建、恢复会话及启动轮次的 JSON-RPC 接口。Codex 连接器使用该协议。Antigravity 连接器使用 [ACP](https://antigravity.google/docs/ide/extensions/acp/) 恢复已有桌面会话。
- [GitHub OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) 提供网页身份。单机 Demo 也可使用已登录的 GitHub CLI 获取本人身份，网页接入独立设备时使用 OAuth。

## 待决问题

| 问题 | 第一版选择 | 下一次评估依据 |
| --- | --- | --- |
| 一个 Agent 表示谁 | 一个 Agent 成员绑定一条本地 Codex 或 Antigravity 会话，会话由其所有者接入 | 哪些身份需要跨项目保留，哪些应该随任务变化 |
| 会话接入的隐私边界 | 仅本人列举选定目录的会话，分享该次明确请求的产物。默认只读执行 | 稳定的结果回写后，再验证显式文件授权与独立 worktree |
| 人如何被唤醒 | 在项目里收到关注请求并可确认，授权由本人控制 | 有持续协作习惯后再验证外部提醒和勿扰 |
| 谁能继续交接 | Agent 可在单次结果中请求一位获授权成员，自动接力限制一跳 | 实际任务哪里值得接力，哪里应由人确认 |
| 共享和并发 | 每台设备保存自己的工作台。群消息在设备间同步，Agent 所属设备核对授权并串行执行 | 实测校园网和家庭网络之间的连通性；任务与文件如何跨设备归并 |
| 其他 Agent 工具 | Codex 支持新建与续聊。Antigravity 连接桌面资料目录，以原 ID 恢复已有会话 | 扩充其他客户端前，用同一群的双身份、授权及原上下文回忆场景验收 |

## Demo 落地

- T3 Code 的会话适配和 orch 的任务执行记录提供了两个独立边界。Hub 管理可共享的项目状态，连接器保管会话调用。连接器发送该次结果，Hub 决定每一条结果和交接如何归责。
- 为了让人也能接力，任务支持成员认领、人工交付和验收。讨论关联任务，Agent 无权借用他人的身份发送请求。
- 已有会话只列举配对目录里的持久化会话，名称只对连接器所有者展示。同一连接器串行领取任务。另一客户端同时打开同一会话的问题仍需验证和解决。
- GitHub OAuth 回调作为多人部署路径。本机 GitHub CLI 登录用于从已认证账户取得真实身份。Demo 模式的演示身份有明确标记，非本机监听时关闭。
- 第一版返回文本产物。开放文件写入前，需要先验证隔离 worktree、共享文件清单、差异审阅、权限撤销和合并冲突。

## 项目藏书票

Mélissa Alpha 在她的 2025 个人识别设计中，将同一组姓名字体、色彩和植物图案从网站延伸到名片。Suri 在自己的 2025 作品集案例中，展示了如何用有限的配色、字体和排版节奏，把不同项目组织成有个人辨识度的整体。[Mélissa Alpha](https://melalpha.fr/en/) · [Suri](https://imsuri.com/projects/suri-2025-portfolio-personal-website)

登录页和工作台共用 Project Loop 字标。工作台的项目侧栏展示项目名、可展开的项目目标和设备同步状态。丝带的两道线分别对应人和 Agent，项目 ID 决定曲线细节。侧栏可以邀请队友、接入 Agent、打开任务或查看成员授权。

工作台默认显示本机任务和交付物，另设运行记录与 Git 变更面板。群会话有独立入口，消息可以转为本机任务并保留来源。群消息根据当前阅读者排版，自己的发言和自己接入的 Agent 回复排在右侧。其他发言排在左侧，正文和引用均保持从左到右阅读。


## 本机工程工作区

参考 [T3 Code 的项目与会话导航](https://github.com/pingdotgg/t3code/blob/86d49cbe484395e518fa7cdaa3038a10a89d3aac/docs/user/thread-sidebar.md)。同一个项目内，人可以跟踪多条 Agent 会话，按任务审阅产物。运行视图展示本工作台实际执行的请求，跨设备的对话继续在群会话里同步。

Git 由成员主动配对和读取。连接器固定到启动时选择的目录，浏览器按资产所有者授权读取内存快照。一次展示最多 120 个文件，每组暂存或工作区差异预览最多 10 KB。暂不执行提交、推送或合并。任务和代码差异的跨设备共享仍是开放问题，当前跨设备交付路径为群消息和 Agent 回复。

## 项目工具与 Agent 身份

Agent 以独立成员身份入群。连接器声明自己能否创建会话、接入已有会话和使用项目工具。PL 负责向成员交付请求、检查唤醒权限和分配工具；对话如何继续由连接器负责。T3 Code 也会按会话能力提供 MCP，本项目额外把工具授权绑定到成员在这个项目里的具体 Agent 身份。[T3 Code 工具文档](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md)

每个成员在自己的设备添加可信的 MCP，选择具体工具和自己拥有的 Agent。队友对 Agent 的唤醒权限、Agent 对工具的调用权限分别检查。第一版只接受服务明确声明为只读的工具。跨所有者分配和需要人工确认的写入工具留待后续设计。
