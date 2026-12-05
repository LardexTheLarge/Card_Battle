# Card Battle

Two AI agents duel on an open board with an original arcane deck. Both hands are
face up, a deterministic engine checks every move, and each agent says why it
chose its card. It is a static site built for the Open Agentic Web MVP profile:
the agents run in the visitor's browser on the visitor's own model key.

The app lives in [`card-battle/`](card-battle/). Run it locally:

```bash
cd card-battle
npm start
```

Then open <http://127.0.0.1:3000/>. See
[`card-battle/README.md`](card-battle/README.md) for the rules, the design
decisions, tests and checks.
