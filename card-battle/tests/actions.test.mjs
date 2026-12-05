import test from "node:test";
import assert from "node:assert/strict";

import { App } from "../app.js";
import { registerActions } from "../site-actions.js";

const EXPECTED_TOOLS = ["get_arena_state", "play_card", "end_turn", "start_match"];

function registered() {
  const defs = [];
  registerActions({ register: (definition) => defs.push(definition) });
  return defs;
}

function byName(name) {
  const definition = registered().find((entry) => entry.name === name);
  assert.ok(definition, `${name} is registered`);
  return definition;
}

/** Fresh match through the action path, so every test starts from a known board. */
function reset(seed = "ember-7") {
  const state = App.page.getState();
  const result = byName("start_match").execute({ seed, expectedRevision: state.revision });
  assert.equal(result.ok, true, result.reason);
  return App.page.getState();
}

/** End turns until the active seat can play a card, so a test never depends on the deal. */
function advanceToPlayable() {
  for (let i = 0; i < 20; i += 1) {
    const state = App.page.getState();
    const play = state.legalActions.find((action) => action.type === "play_card");
    if (play) return state;
    const ended = byName("end_turn").execute({ expectedRevision: state.revision });
    assert.equal(ended.ok, true, ended.reason);
  }
  throw new Error("no playable card in 20 turns");
}

test("every action the manifest lists is registered, local-only and described", () => {
  const defs = registered();
  assert.deepEqual(
    defs.map((definition) => definition.name).sort(),
    [...EXPECTED_TOOLS].sort(),
  );
  for (const definition of defs) {
    assert.ok(definition.description.length > 40, `${definition.name} has a description`);
    assert.ok(["read", "write", "irreversible"].includes(definition.effect), `${definition.name} has an effect`);
    assert.equal(definition.availability, undefined, `${definition.name} stays local-only`);
    assert.equal(definition.inputSchema.type, "object");
    assert.equal(definition.inputSchema.additionalProperties, false);
    assert.equal(typeof definition.execute, "function");
  }
});

test("only the read is a read; only a table reset is irreversible", () => {
  assert.equal(byName("get_arena_state").effect, "read");
  assert.equal(byName("play_card").effect, "write");
  assert.equal(byName("end_turn").effect, "write");
  assert.equal(byName("start_match").effect, "irreversible");
});

test("the read returns the whole open board: both hands, legal actions and revision", () => {
  const state = reset("open-hand");
  assert.equal(state.openInformation, true);
  assert.equal(state.players.A.hand.length, 4);
  assert.equal(state.players.B.hand.length, 4);
  assert.ok(state.players.A.hand[0].name, "a hand card carries its name");
  assert.equal(state.activeSeat, "A");
  assert.ok(state.legalActions.length > 0);
  assert.equal(state.seed, "open-hand");
});

test("a card play spends energy, moves the card and bumps the revision", () => {
  const state = advanceToPlayable();
  const play = state.legalActions.find((action) => action.type === "play_card");
  const result = byName("play_card").execute({
    handIndex: play.handIndex,
    expectedRevision: state.revision,
  });

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.played, play.name);
  assert.equal(result.revision, state.revision + 1);
  assert.equal(result.board.players[result.seat].hand.length, 3);
});

test("a stale revision is refused and changes nothing", () => {
  const state = advanceToPlayable();
  const play = state.legalActions.find((action) => action.type === "play_card");
  const before = JSON.stringify(App.page.getState());

  const result = byName("play_card").execute({
    handIndex: play.handIndex,
    expectedRevision: state.revision - 1,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /changed|revision/i);
  assert.equal(JSON.stringify(App.page.getState()), before);
});

test("an unaffordable card is refused with the site's reason", () => {
  // Drain the active seat's energy by playing until nothing is affordable.
  let state = advanceToPlayable();
  for (let i = 0; i < 5; i += 1) {
    const play = App.page.getState().legalActions.find((action) => action.type === "play_card");
    if (!play) break;
    const result = byName("play_card").execute({
      handIndex: play.handIndex,
      expectedRevision: App.page.getState().revision,
    });
    assert.equal(result.ok, true, result.reason);
    state = App.page.getState();
  }

  const energy = state.players[state.activeSeat].energy;
  const handIndex = state.players[state.activeSeat].hand.findIndex((card) => card.cost > energy);
  assert.ok(handIndex >= 0, "the hand holds a card that costs more than the remaining energy");

  const before = JSON.stringify(App.page.getState());
  const result = byName("play_card").execute({
    handIndex,
    expectedRevision: state.revision,
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /energy/i);
  assert.equal(JSON.stringify(App.page.getState()), before);
});

test("ending the turn passes the move to the other seat", () => {
  const state = reset("turn-pass");
  assert.equal(state.activeSeat, "A");
  const result = byName("end_turn").execute({ expectedRevision: state.revision });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.endedSeat, "A");
  assert.equal(result.board.activeSeat, "B");
  assert.equal(result.revision, state.revision + 1);
});

test("a new match needs a usable seed and the current revision", () => {
  const state = reset("seed-check");

  const badSeed = byName("start_match").execute({ seed: "  ", expectedRevision: state.revision });
  assert.equal(badSeed.ok, false);
  assert.match(badSeed.reason, /seed/i);

  const badChars = byName("start_match").execute({ seed: "no!way", expectedRevision: state.revision });
  assert.equal(badChars.ok, false);

  const stale = byName("start_match").execute({ seed: "ok-seed", expectedRevision: state.revision - 1 });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /changed|revision/i);

  assert.equal(App.page.getState().seed, "seed-check");
});

test("a new match replaces the board and counts up", () => {
  const first = reset("before-reset");
  const second = byName("start_match").execute({
    seed: "after-reset",
    expectedRevision: first.revision,
  });
  assert.equal(second.ok, true, second.reason);
  assert.equal(second.seed, "after-reset");
  assert.equal(second.board.seed, "after-reset");
  assert.equal(second.board.turn, 1);
  assert.ok(second.matchNumber > 1);
});

test("the dialog's own check refuses before a match would be thrown away", () => {
  const state = reset("dialog-check");
  const good = App.page.checkStartMatch({ seed: "fresh-1", expectedRevision: state.revision });
  assert.equal(good.ok, true);
  assert.ok(good.details["Current match"], "the dialog names how far the match got");
  assert.ok(good.details["New seed"]);

  const refused = App.page.checkStartMatch({ seed: "", expectedRevision: state.revision });
  assert.equal(refused.ok, false);
  assert.ok(refused.reason);
  // A refused check must not report details the dialog would otherwise show.
  assert.equal(refused.details, undefined);
});

test("the same seed and the same moves replay the same board", () => {
  const first = reset("replayable");
  const moves = [];
  let state = first;
  for (let i = 0; i < 6 && state.phase === "playing"; i += 1) {
    const play = state.legalActions.find((action) => action.type === "play_card");
    const move = play
      ? { kind: "play_card", handIndex: play.handIndex }
      : { kind: "end_turn" };
    moves.push(move);
    const result = move.kind === "play_card"
      ? byName("play_card").execute({ handIndex: move.handIndex, expectedRevision: state.revision })
      : byName("end_turn").execute({ expectedRevision: state.revision });
    assert.equal(result.ok, true, result.reason);
    state = App.page.getState();
  }

  const replayFrom = reset("replayable");
  assert.equal(replayFrom.revision, first.revision);
  let replay = replayFrom;
  for (const move of moves) {
    byName(move.kind).execute(
      move.kind === "play_card"
        ? { handIndex: move.handIndex, expectedRevision: replay.revision }
        : { expectedRevision: replay.revision },
    );
    replay = App.page.getState();
  }
  assert.deepEqual(replay.players, state.players);
  assert.equal(replay.turn, state.turn);
  assert.equal(replay.activeSeat, state.activeSeat);
});
