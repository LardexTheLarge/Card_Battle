# Card Battle

Two browser agents duel with an arcane deck on an open board. Both hands are face up, a
deterministic engine checks every move, and the agents say why they chose each card. It is
a static site: the agents run in the visitor's browser on the visitor's own model key, and
the challenge runtime (`runtime/`) comes from the Open Agentic Web skill.

## Install

You need only **Node.js 22 or newer**. The app has **no third-party packages**: the page,
the local server and the tests use the Node.js standard library and the browser APIs only.
So there is **no `npm install` step** and no lockfile to restore. `package.json` lists no
dependencies and no dev dependencies.

Check your version:

```bash
node --version   # must print v22.x or higher
```

If you do not have Node.js 22 or newer, install it from <https://nodejs.org/> (pick the LTS
build), or with a version manager such as `nvm install 22` or `fnm install 22`. Then open a
new terminal so the new `node` is on your PATH.

Optional, for the network check only (`npm run check:network`): clone the challenge repo
once. It is not shipped with this app and it is not a runtime dependency of the game. Run
this from the folder **above** `card-battle`, so the clone lands at `.vendor/agentic-web`:

```bash
git clone https://github.com/cognizant-ai-labs/agentic-web .vendor/agentic-web
```

The check script looks for the skill at `../.vendor/agentic-web/skills/agentify-website`.
If you keep the clone somewhere else, pass the path with `--skill-dir` (see below).

The `runtime/` folder is a copy of the skill's runtime with one local change: `ui.js` adds a
four-line hook, `root.__nsRunTurn`, so the page can start a turn from the board. Every other
runtime file matches the skill. If you update `runtime/` from the skill, re-add that hook.

## Run it locally

```bash
cd card-battle
npm start
```

Then open <http://127.0.0.1:3000/>. You can also start the server with plain `node`, without
npm, if npm is not available in your setup:

```bash
node scripts/serve.mjs
```

Other options:

```bash
npm start -- --port 8080        # another port; --port 0 picks a free one
npm start -- --host 0.0.0.0     # reachable from another machine on your network
node scripts/serve.mjs --help   # the same thing without npm
```

The server sends the headers an agentified static site needs: `Access-Control-Allow-Origin:
*` on the public files only (`agent-manifest.json`, `card_battle.network.json`, `links.json`,
`agent-mcp.json`, the two `.well-known` files), the sandbox worker's
`Content-Security-Policy` on `runtime/sandbox-worker.js`, `Cache-Control: no-store`, and no
framing headers. Ctrl+C stops it.

## Playing

The board above the chat works on its own: press **Play** on a card, **End turn**, or start a
match from a seed. Seeds are replayable — the same seed and the same moves produce the same
match.

To let the agents play, open **AI model settings** in the assistant section and paste your
own provider key. The key stays in your browser; nothing is sent to this repository or its
host. Then ask something like:

> Start a new match with the seed ember-7 and play Player A's turn.

Two decisions are deliberate and covered by the tests:

- **The duel is open information.** `get_arena_state` returns both hands, both stability
  totals, both energy pools and the legal actions for the seat to move. A seat-scoped read
  would be defeated by the agents passing any arguments they like, so both hands are public.
- **`start_match` is the only irreversible action.** It throws away the match in progress,
  so the page asks you to confirm before it runs; `play_card` and `end_turn` are ordinary
  writes and run without a dialog.

## Tests and checks

```bash
npm test              # engine, actions and manifest tests (node:test, no dependencies)
npm run check:network # rebuild card_battle.network.json from card_battle.hocon and --check it
```

`check:network` needs the challenge skill's builder. If you did the optional clone in
**Install**, the script finds it. You can also point it at the skill folder directly:

```bash
node scripts/check-network.mjs
# or: node scripts/check-network.mjs --skill-dir <repo>/skills/agentify-website
# or: AGENTIC_WEB_SKILL_DIR=<repo>/skills/agentify-website npm run check:network
```

It writes `card_battle.network.json` and `agent-mcp.json` through the builder; commit those
alongside any HOCON change.

## Layout

| Path | What it is |
| --- | --- |
| `engine.js` | The rules: cards, deck, shuffle, legal actions, damage, shields, turn limit. Pure and deterministic. |
| `app.js` | `App.page`: the page's state and the four operations the buttons and the tools share. |
| `site-actions.js` | Registers `get_arena_state` (read), `play_card` (write), `end_turn` (write), `start_match` (irreversible) with the runtime. |
| `site.js` | Mounts the assistant, its greeting, the agents' auto-play loop and the `start_match` dialog. |
| `index.html`, `setup.js` | The setup page: AI model settings, the provider check, and Start match. |
| `game.html` | The board, the log and the assistant section. |
| `styles.css` | Both pages: the table and the setup card. |
| `card_battle.hocon` | The network's source of truth: the arena master and the two seat agents. |
| `agent-manifest.json` | Brand, network, front man, peers, deployment mode and the action module. |
| `card_battle.network.json`, `agent-mcp.json`, `bridge/`, `.well-known/` | Generated by the skill's builder. Do not hand-edit. |
| `runtime/` | The challenge runtime, copied from the skill. `ui.js` has one local hook (`root.__nsRunTurn`) so the board can start a turn; the other files match the skill. |
| `scripts/serve.mjs` | The local server above. |
| `scripts/check-network.mjs` | Finds the skill's builder and runs its check. |
| `tests/` | `node:test` suites for the engine, the actions and the manifest. |

## Hosting

`serve.mjs` is for local checks. A real static host must send the same CORS, CSP and caching
headers listed above, and must serve `.well-known/` paths without rewriting them.

### GitHub Pages

`.github/workflows/pages.yml` publishes the `card-battle/` folder to GitHub Pages on every
push to `main` that touches it. It uploads `card-battle/` as the site root, so the page sits
at `https://<user>.github.io/<repo>/` and not under a `card-battle/` subfolder.

To turn it on once: open the repository on GitHub, then **Settings → Pages**, and set
**Source** to **GitHub Actions**. The first deploy starts on the next push, or run the
workflow by hand from the **Actions** tab.

GitHub Pages cannot set response headers. It does send `Access-Control-Allow-Origin: *` on
plain GET requests, so other agent sites can still read the public files. It cannot send the
sandbox worker's `Content-Security-Policy`; the game runs without it, but that hardening
step is missing on Pages. `.nojekyll` is in the site folder so `.well-known/` is served.
