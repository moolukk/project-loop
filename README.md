# Project Loop

[中文使用指南](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

Bring a coding conversation into your team's project room. A teammate can @ your Codex or Antigravity agent and ask about a decision you made together yesterday. The agent resumes that same session on your computer and posts its answer under its own name. You choose which teammates can wake it.

![The workbench showing the local project explorer, branch, changed files and a selected patch](docs/images/workbench.png)

The workspace opens in English. Select **中文** at sign-in or in the top bar to switch languages. Project names, messages and code retain their original language.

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

![A sample conversation showing a teammate and two agents in the same project room](docs/images/project-room.png)

## Work on a project

- **Tasks.** Create a task from a room message, edit its brief and acceptance criteria, and return to the original message from the task. Find work by task ID, title or assignee. Open a deliverable to review its contents.
- **Runs.** Inspect agent requests executed by this workbench. Select a run to see the requester, agent, source task or room message, timestamps and returned result. The status filter also covers queued, failed and cancelled runs.
- **Changes.** Open **Changes → Pair a bridge** and run the generated command with `--workspace` set to your local repository. Use `--git-only` for a standalone repository or enable `--inspect-git` while pairing an agent. Choose **Read changes**, select **Working tree** or **Staged**, then select a file to read its patch. **Refresh** takes another snapshot. This read-only view is private to the person who paired that folder. Untracked files show names only.

### Check the connection before an event

With each teammate on their intended network, open **Project room → Check connection**. A named reply and round-trip time verify that the remote workbench answered this check. Then trade a short message and ask an agent to recall a harmless fact from its original session.

If public discovery fails and both machines can reach each other over a LAN or a private VPN, run `npm run discovery -- --host <private-IPv4>` on one machine. On each device open **Project room → Network settings**, paste the printed `IP:port` in **Team discovery address**, and save. The setting applies immediately to that room. Choose **Restore default** to undo it. The helper binds UDP ports 49751–49753 on the selected private interface. The web UI continues to listen on loopback. [Two-device rehearsal (中文)](docs/team-rehearsal.zh-CN.md)

## What travels between computers?

Room messages, replies, member identities and wake permissions sync over encrypted peer connections. Each computer keeps its own copy. Peers use public discovery nodes by default, and teams can set `LOOP_PEER_BOOTSTRAP` to use a reachable private discovery node. Networks that block UDP may prevent peers from connecting.

Local session mappings and credentials stay on the owner's computer. Within one workbench you can assign tasks, hand over a draft and accept the result. Tasks, approvals, artifacts and code files are local to that workbench. The current agent integrations return text.

The two-workbench test uses an isolated network on one machine. It checks room delivery and whether both providers recall their own prior context. Connectivity between two real campus or home networks is still unverified. [Verification notes (中文)](docs/verification.md)

## Development

Run `npm test` for the local API, session and peer suites. After building, run `npm run test:browser` with Google Chrome installed to exercise the two-person workflow. Both commands work with test identities. The [contributing guide](CONTRIBUTING.md) describes the repository layout and the optional live-provider checks.
