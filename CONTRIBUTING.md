# Contributing to Project Loop

An issue can start with what you tried in the room, what you expected your teammate to see, and what appeared on each device. For session problems, include the operating system and CLI version and say whether the conversation was new or resumed. Use sample messages and leave room codes, pairing commands with tokens, local state files and private session transcripts out of reports.

## Run the checks

Use Node.js 24 or later and install Google Chrome for the browser check.

```sh
npm ci
npm test
npm run build
npm run test:browser
```

The default suites create temporary workbenches and use an isolated peer discovery network. They run without signing in to a provider. To try the UI yourself, copy `.env.example` to `.env`, run `npm start`, and visit [the local workbench](http://127.0.0.1:4738).

## Where to make a change

| Directory | Responsibility |
| --- | --- |
| `client/` | The React workbench, project room, member controls and task views |
| `server/` | Project state, local identity, peer synchronization and wake permissions |
| `bridge/` | Listing, binding and resuming sessions on the owner's computer |
| `test/` | API and peer tests, browser journeys, optional live-provider checks |

For a pull request, describe the user-visible change and which checks you ran. For a UI change, attach a screenshot with sample data. For a new provider, cover the owner's session selection, an unauthorized mention, and an authorized teammate getting a reply from the intended session.

## Optional live checks

`npm run test:live` uses a signed-in GitHub CLI and Codex. `npm run test:peer-live` exercises Codex across two isolated workbenches. `npm run test:multi-live` also needs a dedicated Antigravity IDE session with a known shareable marker. These commands make real provider calls using the tester's account. See the [setup instructions](README.zh-CN.md#验证) and [verification notes](docs/verification.md).
