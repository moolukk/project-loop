# Project Loop

[中文使用指南](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

Run a shared project room for people and their local agents. A teammate can @ your Codex or Antigravity agent and ask about a decision you made together yesterday. The agent resumes that same session on your computer and posts its answer under its own name. You choose which teammates can wake it.

When work gets blocked, the agent or its teammate can flag the shared task and name the person who can help. That person opens the report, discusses the trade-off and records a decision back on the affected tasks. A paired agent can read the confirmed outcome from its existing IDE session.

![A teammate reviewing a proposal, a concern and the affected caption task in Project Loop](docs/images/team-decision.png)

The workspace opens in English. Select **中文** at sign-in or in the top bar to switch languages. Project names, messages and code retain their original language.

**[Download Project Loop for Mac or Windows](https://github.com/moolukk/project-loop/releases/latest)** · Apple silicon (macOS 14+) or Windows x64. Both downloads include the local service and Node.js. The Mac app is ad-hoc signed and has no Apple notarization.

## Mac app

On macOS 14 or later, build the app with the Xcode Command Line Tools and a standalone Node.js 24+ from nodejs.org. From the repository, run `npm ci` and `npm run desktop:mac`. Drag `build/macos/Project Loop.app` into Applications and open it in Finder. This builds for the Mac's architecture and signs the bundle locally.

The app includes the UI, local service and Node runtime. It connects to the existing Project Loop service on port 4738, or starts its own on loopback. New installations store projects in `~/Library/Application Support/Project Loop`. To keep using an existing repository store when its server stops, set the directory before launching the app:

```sh
defaults write org.projectloop.desktop workspaceDirectory "$PWD/.loop"
```

To continue a browser project with the same identity, open **My account → Create Mac sign-in link** in the local workbench. In the app press **⌘O** and paste the link within two minutes. The link signs you in personally and is single-use. The desktop GitHub button uses the Mac's signed-in `gh` account. Your teammates can install their own copy and pair with the project room code.

A shared task can pass between people and their connected IDE sessions. To let a session take or offer ownership, its owner selects the shared task under **IDE reporting** and enables task handoffs. The permission is scoped to that session and task. Open the task, choose **Offer handoff**, and leave what is done, the next step and an original room message. The recipient can accept or decline. The sender can withdraw a pending offer. If both sides act while disconnected, the recipient’s existing reply takes precedence after reconnection. Their reply and the previous owner's note stay together on the task. Disconnected workbenches catch up when the peers reconnect.

## Hand off a source line

In **Workbench → Files**, open your local checkout. Browse its folders or use **Quick open** to search a path, optionally followed by a line number (for example `src/room.ts:42`). Ctrl/Cmd+P opens the file finder from the workbench or room. Ctrl/Cmd+Shift+F searches text in the selected folder. Use the line number in the preview to select a line. **Reference in room** adds the relative path and line to your message draft. A teammate opens it against their own checkout. Checkouts may differ by revision. File contents stay in the browser and the folder selection lasts for this project visit. UTF-8 previews support files up to 512 KB.

## Windows portable app

On an Intel or AMD x64 PC, extract `Project-Loop-*-Windows-x64.zip` and double-click **Start Project Loop.cmd**. The package includes Node and the local service. It opens the workbench in an Edge app window, or the default browser when Edge is unavailable. Keep the launch terminal open during collaboration. Data stays in `%LOCALAPPDATA%\Project Loop` across package upgrades.

Choose a demo profile and enter your teammate's room code, or sign in through `gh auth login` and then double-click **GitHub Login.cmd**. For agent or Git pairing commands, open **Project Terminal.cmd**. Install the corresponding agent or Git on that computer.

Download **Project-Loop-Windows-x64** from a successful [GitHub Actions build](https://github.com/moolukk/project-loop/actions/workflows/check.yml) and extract the outer artifact to get the portable ZIP. To build it on Windows x64, run `npm.cmd ci` and `npm.cmd run desktop:win`.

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

On Windows PowerShell, use `Copy-Item .env.example .env` for the copy step. If your PowerShell policy blocks `npm.ps1`, run the npm commands as `npm.cmd`.

Open [the local workbench](http://127.0.0.1:4738). Enter a display name under **Demo profile**, keep the sample project selected, and choose **Enter demo**. Open **Project room** to see the room. The demo works without a GitHub account or an agent subscription. To sign in with your GitHub identity, authenticate the GitHub CLI on this computer and run `npm run login -- --open` in another terminal.

## Use it with a teammate

1. **Join the same room.** Each person runs their own workbench. From the project room, the host selects **Invite → Create room code** and privately shares the code. On the other computer, select **Enter room code** and paste it. Anyone holding that reusable code can join and read shared history.
2. **Bring a session.** Its owner selects **Connect agent**, chooses a provider, then runs the generated pairing command from the Project Loop checkout with `--workspace` pointing to the original project directory. Select the session and choose **Join project**.
3. **Allow a teammate to wake it.** Open **Members**, select the agent and grant that teammate access. The teammate can now type `@Codex` or select the agent by its project name in the room. The owner's workbench and bridge must be online for the agent to reply. Choose a session whose context you are comfortable sharing through its answers.

| Local agent | Sessions you can bring | Runtime |
| --- | --- | --- |
| Codex | Resume an existing session in the selected workspace, or create one on the first mention | Signed-in Codex CLI |
| Antigravity | Resume an idle IDE conversation by title in its original workspace. For a conversation without a workspace, supply its exact session ID. | Signed-in CLI with `agy acp`; desktop integration verified on macOS with Antigravity 2.35.2 |
| Local model agent | Create a project conversation on its first mention and resume it on the same device | An existing local model server with a Chat Completions endpoint. Tool use requires a model that can generate function calls. [Set up a connector](docs/connector-protocol.md) |
| Custom connector | Attach or create sessions and use project tools according to the capabilities the connector reports | A local program implementing the [connector protocol](docs/connector-protocol.md) |

## Give several agents the same tool

In **Workbench → Tools → Add server**, enter a name and the URL of an MCP server running on your computer. Choose **Read tool list**, select the tools and the agent identities allowed to use them, then **Save access**. A teammate with wake permission can now mention either agent and ask it to use the tool. Restart bridges from older checkouts to advertise their capabilities.

For example, grant two agents the score lookup from a competition scoreboard and ask each for the current score. Both read from the service you configured. Each agent continues its own conversation. Open **Runs → Tool calls** on the agent owner’s workbench to see which tools actually returned.

If you already start the MCP with a terminal command, run it through the local adapter, for example `node scripts/share-mcp.mjs --name scoreboard -- node /path/to/score-mcp.mjs`. Paste the printed URL into **Tools** and keep the terminal open. The same name reuses its URL after restart, so the agents keep their assignments. Pass a required environment variable by name with `--env NAME` before `--`.

Choose a trusted local Streamable HTTP server on `127.0.0.1` or `[::1]`. The first version accepts tools the server explicitly marks read-only and returns text or structured data to the agent. Remote URLs, workbench-managed authentication headers and write tools are currently unsupported. Each configuration belongs to one owner in one project. Revocation works even if the tool service is offline and takes effect on subsequent calls in a running turn. Teammates see the answer the agent posts to the room.

![A sample conversation showing a teammate and two agents in the same project room](docs/images/project-room.png)

## Work on a project

- **Tasks.** Create a task from a room message, edit its brief and acceptance criteria, and return to the original message from the task. Find work by task ID, title or assignee. Open a deliverable to review its contents.
- **Runs.** Inspect agent requests executed by this workbench. Select a run to see the requester, agent, source task or room message, timestamps and returned result. The status filter also covers queued, failed and cancelled runs.
- **Changes.** Open **Changes → Pair a bridge** and run the generated command with `--workspace` set to your local repository. Use `--git-only` for a standalone repository or enable `--inspect-git` while pairing an agent. Choose **Read changes**, select **Working tree** or **Staged**, then select a file to read its patch. **Refresh** takes another snapshot. This read-only view is private to the person who paired that folder. Untracked files show names only.

### Coordinate work and make a decision

1. Share a task with the room. The person who shared it can use **Assign & schedule** to publish a teammate and an optional due date. Any member can use **Post task update** to report progress, flag a blocker, or ask for review.
2. **Needs you** on the task board shows blockers that name you and proposals waiting for your decision. Open **Team updates** for unread changes, changes affecting your work, or the complete history. Marking updates as read applies to your identity on this workbench.
3. From a room message choose **Propose decision from message**, or start in **Decisions**. Add a proposal, its scope, the human decision owner, and any related shared tasks. Members can register support, disagreement or a comment. The owner records the final wording and reason, declines, or reopens the question. The linked tasks and the decision keep the discussion and outcomes together.
4. A paired IDE session with a reporting grant can use `report_progress` with kind `proposal`, a title, rationale in `text`, a human `ownerId` and optional `scope`. Task-scoped `project_context` includes confirmed decisions linked to that task. The Mac app and web interface use the same room data.

### Let an agent report from its own IDE session

1. Open a task in **Workbench** and choose **Share task title and status with room**. Teammates can now open the task on their own workbenches.
2. Open your connected Codex or Antigravity session in the sidebar. Under **IDE progress reports**, select the shared task and enable reporting. Run the displayed command from the project's root in your IDE terminal, paste the key when prompted, and reload the project's MCP tools before continuing the same conversation. Choose room-only reporting if the agent just needs to share progress.
3. Work in the bound session. The agent can publish a milestone, mark the task blocked and mention the teammate who can unblock it, or submit it for review. The team sees the update in the room. The person named also sees it under **Mentions**. A person accepts or reopens the task.

To hear a paired session’s own view, enable **Discuss decisions for this task** under its IDE progress reports. The session can read a linked proposal, its source message and earlier replies, then respond in its own name. Open the arrow next to a reply to find the exact words in the project room. The designated decision owner can confirm or reopen the choice.

Each teammate installs reporting on their own computer. The installer configures the project’s MCP tools and reporting instructions. Codex loads project tools in trusted projects. The key lives separately in the user’s home directory. Antigravity may ask for permission to run the local reporting command. The installer also prints a command that resumes the same desktop conversation in the project’s IDE terminal. Choose **Revoke access** in the same panel to stop reporting.

### Check the connection before an event

With each teammate on their intended network, open **Project room → Check connection**. A named reply and round-trip time verify that the remote workbench answered this check. Then trade a short message and ask an agent to recall a harmless fact from its original session.

If public discovery fails and both machines can reach each other over a LAN or a private VPN, run `npm run discovery -- --host <private-IPv4>` on one machine. On each device open **Project room → Network settings**, paste the printed `IP:port` in **Team discovery address**, and save. The setting applies immediately to that room. Choose **Restore default** to undo it. The helper binds UDP ports 49751–49753 on the selected private interface. The web UI continues to listen on loopback. [Two-device rehearsal (中文)](docs/team-rehearsal.zh-CN.md)

## What travels between computers?

Room messages, replies, member identities and wake permissions sync over encrypted peer connections. Each computer keeps its own copy. Peers use public discovery nodes by default, and teams can set `LOOP_PEER_BOOTSTRAP` to use a reachable private discovery node. Networks that block UDP may prevent peers from connecting.

Sharing a task publishes its title, reported status and review decision. Explicitly published plans add the assignee and date. Proposals, decision owners, comments, outcomes, scopes and selected shared-task links are visible to the room. Agent progress and selected mentions travel as room messages. Task briefs, artifacts, files, private IDE transcripts, local session mappings and credentials stay on their owner's computer.

The two-workbench test uses an isolated network on one machine. It checks room delivery and whether both providers recall their own prior context. Connectivity between two real campus or home networks is still unverified. [Verification notes (中文)](docs/verification.md)

## Development

Run `npm test` for the local API, session and peer suites. After building, run `npm run test:browser` with Google Chrome installed to exercise the two-person workflow. Both commands work with test identities. The [contributing guide](CONTRIBUTING.md) describes the repository layout and the optional live-provider checks.
