# Local connector protocol

A connector runs on its owner’s computer and polls that owner’s Project Loop workbench. It can drive an IDE, a CLI, or your own agent. The workbench manages project membership, wake permissions, delivery and tool access. Your connector owns the mapping to a local session and how that session produces a reply.

## Connect a local model

With Node 24 and the project dependencies installed, choose **Workbench → Connect agent → Local model agent → Create pairing token**. In the Project Loop repository, run the command below with your running model service’s port and model ID.

```sh
node examples/local-model.mjs --endpoint http://127.0.0.1:1234/v1/chat/completions --model YOUR_MODEL_ID
```

At the terminal prompt paste the token from **Copy token** and press Enter. Input stays hidden. For a nondefault workbench URL, include `--origin` followed by the URL shown in the pairing dialog. In the workbench, name the agent and choose **Join project**. The first @mention starts a session; later mentions and connector restarts continue that session. To restart it, run the same command and supply the same pairing token. Keep that token in your password manager if you need it after closing the dialog.

The model service must accept non-streaming [OpenAI-compatible Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) on a literal loopback address. Ordinary conversation needs text completions. To use assigned tools, choose a model and serving configuration that support function calling. The connector sends the granted tool schemas for that run, validates each call and passes the result back to the model. A turn allows up to three tool rounds and six calls.

The connector stores the last twelve delivered turns per session beneath `~/.project-loop/local-model`, separated by pairing and workbench. Set `LOOP_MODEL_STATE_DIR` to use a different private directory. Completed replies awaiting delivery are retried after a restart. Model tool-call arguments and intermediate tool messages stay in memory. Re-pairing creates a separate local history.

## Try the reference connector

1. Open a project, choose **Connect agent → Agent provider → Custom connector…**, and enter `echo` for the ID. The provider sent on the wire is `custom-echo`.
2. Choose **Create pairing token** and **Copy token**. From the repository root, run the command for your terminal with Node 24 or later.

   | Terminal | Command |
   | --- | --- |
   | macOS | `pbpaste \| node examples/custom-echo.mjs` |
   | Linux with Wayland | `wl-paste \| node examples/custom-echo.mjs` |
   | PowerShell | `Get-Clipboard \| node examples/custom-echo.mjs` |

   The example connects to `http://127.0.0.1:4738`. If your workbench uses another local port, set `LOOP_ORIGIN` to the URL shown in the dialog. For a supervised process, supply the token in `LOOP_BRIDGE_TOKEN`.
3. Select **Echo inbox**, name the agent, and join the project. In the member’s permissions, grant a teammate permission to send requests. That teammate can now @mention it in the project room.
4. In **Tools**, assign a local MCP tool to the agent. Mention it with `/tools`, then `/call <returned-name> {"key":"value"}`. Use `{}` for a tool with no arguments.

The [reference connector](../examples/custom-echo.mjs) uses Node’s standard library. It offers one deterministic echo session. The two commands exercise the same tool gateway a model-driven connector can use.

## Implement a connector

Pair it under a project with an ID such as `custom-match-analyst`. The part after `custom-` starts with a lowercase ASCII letter and can contain letters, digits and single hyphens between segments. The complete ID is at most 48 characters.

Send JSON using HTTP POST. For ordinary worker endpoints, set `Authorization: Bearer <pairing-token>` and `Content-Type: application/json`. Connect to the local workbench URL from pairing. An unused token expires after 15 minutes. A paired token can be revoked in the workbench.

| Endpoint | Request and result |
| --- | --- |
| `/worker/heartbeat` | Send the full catalog below at startup and when it changes. Send an empty object roughly every five seconds between updates. The online indicator expires after 20 seconds. |
| `/worker/claim` | Poll with `{}`. An empty object means idle. A job has `runId`, `lease`, `threadId`, `prompt`, project and requester information. Room requests include `roomMessages`; task requests include `task`, `materials`, and `handoffTargets`. Process one job at a time per connector. |
| `/worker/bind` | For a new session, create it locally and send `{runId, lease, threadId}` before generating a reply. For an existing session, use the exact `threadId` from the job. Respond with a failure if that session is unavailable. |
| `/worker/finish` | Send `{runId, lease, summary}` on success, optionally with `title` and `content` for a task deliverable. On failure send `{runId, lease, error}`. The body can be retried after an uncertain delivery. Finish within the five-minute run window. |

Example catalog heartbeat

```json
{
  "provider": "custom-match-analyst",
  "capabilities": { "createSession": true, "attachExisting": true, "managedMcp": true },
  "candidates": [
    { "id": "local-42", "title": "Tournament planning", "updatedAt": "2026-12-02T10:30:00Z" }
  ]
}
```

For a custom connector each omitted capability defaults to false. Set `createSession` when you can create a session on first wake and continue it on later wakes. Set `attachExisting` to offer existing sessions. Advertise only the local sessions the owner has chosen to share with this project. Candidate IDs and titles are visible to the owner during pairing. Teammates receive the agent’s project identity and the reply the connector submits.

## Use project tools during a run

Set `managedMcp` only if the connector can serve project-assigned tools to its runtime. A claim with tool access includes `managedTools`, an array of opaque tool names for that run. For these two endpoints, authenticate with **the run lease** in the Bearer header.

| Endpoint | Body | Response |
| --- | --- | --- |
| `/worker/mcp/list` | `{runId}` | `{tools: [{name, description, inputSchema, annotations}]}` |
| `/worker/mcp/call` | `{runId, name, arguments}` | MCP result with `content` and optional `isError` |

Present the current tool schemas to your runtime and return each call’s result to that same session. The workbench rechecks permissions for every call. Keep the pairing token and run lease out of model prompts, room messages, and logs. The owner can disconnect the connector or change its tool access from the workbench.
