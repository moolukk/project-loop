# Project Loop

[中文使用指南](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

Bring a coding conversation into your team's project room. A teammate can @ your Codex or Antigravity agent and ask about a decision you made together yesterday. The agent resumes that same session on your computer and posts its answer under its own name. You choose which teammates can wake it.

![A project room showing a teammate addressing Codex and Antigravity and each agent replying](docs/images/project-room.png)

*Example conversation in the running workbench, using sample messages. Your messages and your agents’ replies appear on the right. The interface is currently in Chinese.*

## Try it locally

Install Node.js 24 or later, then run:

```sh
git clone https://github.com/moolukk/project-loop.git
cd project-loop
npm ci
npm run build
cp .env.example .env
npm start
```

Open [the local workbench](http://127.0.0.1:4738). Enter a display name under **演示身份**, keep the sample project selected, and choose **进入演示**. Open **群会话** to see the room. The demo works without a GitHub account or an agent subscription. To sign in with your GitHub identity, authenticate the GitHub CLI on this computer and run `npm run login -- --open` in another terminal.

## Use it with a teammate

1. **Join the same room.** Each person runs their own workbench. From the project room, the host selects **邀请队友 → 生成群码** and privately shares the code. On the other computer, select **输入群码** and paste it. Anyone holding that reusable code can join and read shared history.
2. **Bring a session.** Its owner selects **拉入 Agent**, chooses a provider, then runs the generated pairing command from the Project Loop checkout with `--workspace` pointing to the original project directory. Select the session and choose **加入项目**.
3. **Allow a teammate to wake it.** Open **成员**, select the agent and grant that teammate access. The teammate can now type `@Codex` or select the agent by its project name in the room. The owner's workbench and bridge must be online for the agent to reply. Choose a session whose context you are comfortable sharing through its answers.

| Local agent | Sessions you can bring | Runtime |
| --- | --- | --- |
| Codex | Resume an existing session in the selected workspace, or create one on the first mention | Signed-in Codex CLI |
| Antigravity | Resume an idle IDE conversation by title in its original workspace. For a conversation without a workspace, supply its exact session ID. | Signed-in CLI with `agy acp`; desktop integration verified on macOS with Antigravity 2.35.2 |

## What travels between computers?

Room messages, replies, member identities and wake permissions sync over encrypted peer connections. Each computer keeps its own copy. Peers use public discovery nodes by default, and teams can set `LOOP_PEER_BOOTSTRAP` to use a reachable private discovery node. Networks that block UDP may prevent peers from connecting.

Local session mappings and credentials stay on the owner's computer. Within one workbench you can assign tasks, hand over a draft and accept the result. Tasks, approvals, artifacts and code files are local to that workbench. The current agent integrations return text.

The two-workbench test uses an isolated network on one machine. It checks room delivery and whether both providers recall their own prior context. Connectivity between two real campus or home networks is still unverified. [Verification notes (中文)](docs/verification.md)

## Development

Run `npm test` for the local API, session and peer suites. After building, run `npm run test:browser` with Google Chrome installed to exercise the two-person workflow. Both commands work with test identities. The [contributing guide](CONTRIBUTING.md) describes the repository layout and the optional live-provider checks.
