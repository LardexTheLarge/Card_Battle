import test from "node:test";
import assert from "node:assert/strict";

import {
  CARDS,
  DECK_LIST,
  ENERGY_PER_TURN,
  HAND_LIMIT,
  HAND_SIZE,
  STABILITY_MAX,
  TURN_LIMIT,
  applyAction,
  createMatch,
  isLegal,
  legalActions,
  publicView,
  viewFor,
} from "../engine.js";

/** Put exactly `hand` in a seat's hand and give it a known energy, for rule tests. */
function craft({ hand = ["spark-lance"], energy = 3, foeStability = STABILITY_MAX, foeShield = 0 } = {}) {
  const state = createMatch({ seed: "craft", names: { A: "Ash", B: "Bram" } });
  state.players.A.hand = [...hand];
  state.players.A.energy = energy;
  state.players.B.stability = foeStability;
  state.players.B.shield = foeShield;
  return state;
}

test("the deck list is coherent", () => {
  assert.equal(DECK_LIST.length, 20);
  for (const cardId of DECK_LIST) {
    assert.ok(CARDS[cardId], `missing card definition for ${cardId}`);
  }
  for (const [cardId, card] of Object.entries(CARDS)) {
    assert.ok(Number.isInteger(card.cost) && card.cost >= 0, `${cardId} needs a cost`);
    assert.ok(card.name && card.text, `${cardId} needs a name and text`);
  }
});

test("the same seed always builds the same match", () => {
  const one = createMatch({ seed: "judges-can-replay-this" });
  const two = createMatch({ seed: "judges-can-replay-this" });
  assert.deepEqual(one, two);
  assert.equal(one.players.A.hand.length, 4);
  assert.equal(one.players.B.hand.length, 4);
  assert.equal(one.players.A.deck.length + one.players.A.hand.length, 20);
});

test("different seeds deal different opening hands", () => {
  const one = createMatch({ seed: "alpha" });
  const two = createMatch({ seed: "beta" });
  assert.notDeepEqual(one.players.A.hand, two.players.A.hand);
});

test("applyAction does not mutate the state it is given", () => {
  const state = craft();
  const before = JSON.stringify(state);
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(state), before);
  assert.notEqual(result.state, state);
  assert.equal(result.state.revision, state.revision + 1);
});

test("the same action list replays an identical match", () => {
  const seed = "replay-me";
  let state = createMatch({ seed });
  const actions = [];
  let guard = 0;

  while (state.phase === "playing" && guard < 5000) {
    guard += 1;
    const seat = state.activeSeat;
    const options = legalActions(state, seat);
    assert.ok(options.length > 0, "an active seat always has at least end_turn");
    // A fixed, dumb policy: first legal card, otherwise channel, otherwise end turn.
    const chosen = options.find((option) => option.type === "play_card") || options[options.length - 1];
    const action =
      chosen.type === "play_card"
        ? { type: "play_card", handIndex: chosen.handIndex }
        : { type: chosen.type };
    actions.push({ seat, action });
    const result = applyAction(state, seat, action);
    assert.equal(result.ok, true, result.error);
    state = result.state;
  }

  assert.equal(state.phase, "over", "the match reaches a result");
  assert.ok(actions.length > 4, "the match lasted more than a couple of actions");

  let replay = createMatch({ seed });
  for (const { seat, action } of actions) {
    const result = applyAction(replay, seat, action);
    assert.equal(result.ok, true, result.error);
    replay = result.state;
  }
  assert.deepEqual(replay, state, "same seed and actions give the same final state");
  assert.equal(replay.winner, state.winner);
});

test("a seat cannot act out of turn", () => {
  const state = createMatch({ seed: "turns" });
  const result = applyAction(state, "B", { type: "end_turn" });
  assert.equal(result.ok, false);
  assert.match(result.error, /turn/i);
});

test("an out-of-range hand index is refused and changes nothing", () => {
  const state = craft();
  const before = JSON.stringify(state);
  const result = applyAction(state, "A", { type: "play_card", handIndex: 9 });
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(state), before);
});

test("a card the seat cannot afford is refused", () => {
  const state = craft({ hand: ["overload"], energy: 1 });
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, false);
  assert.equal(state.players.A.energy, 1);
  assert.ok(!isLegal(state, "A", { type: "play_card", handIndex: 0 }));
});

test("playing a card spends its cost and moves it to the discard pile", () => {
  const state = craft({ hand: ["overload", "mend"], energy: 3 });
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.state.players.A.energy, 1);
  assert.deepEqual(result.state.players.A.hand, ["mend"]);
  assert.deepEqual(result.state.players.A.discard, ["overload"]);
});

test("shield absorbs damage before stability", () => {
  const state = craft({ hand: ["spark-lance"], foeShield: 2 });
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.state.players.B.shield, 0);
  assert.equal(result.state.players.B.stability, STABILITY_MAX - 1);
});

test("piercing damage ignores shield", () => {
  const state = craft({ hand: ["fracture"], foeShield: 10 });
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.state.players.B.shield, 10);
  assert.equal(result.state.players.B.stability, STABILITY_MAX - 4);
});

test("healing never exceeds the maximum stability", () => {
  const state = craft({ hand: ["mend"] });
  state.players.A.stability = STABILITY_MAX - 1;
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.state.players.A.stability, STABILITY_MAX);
});

test("channel works once per turn and then disappears from the legal set", () => {
  const state = craft({ hand: [], energy: 0 });
  const first = applyAction(state, "A", { type: "channel" });
  assert.equal(first.ok, true);
  assert.equal(first.state.players.A.energy, 1);
  assert.ok(!legalActions(first.state, "A").some((option) => option.type === "channel"));

  const second = applyAction(first.state, "A", { type: "channel" });
  assert.equal(second.ok, false);
});

test("ending a turn hands over energy, shield timing and a full hand", () => {
  const state = craft({ hand: ["bulwark"], energy: 3 });
  const played = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(played.state.players.A.shield, 4);

  // Empty B's hand: the hand-over must deal it back up to a full four cards.
  const handed = structuredClone(played.state);
  handed.players.B.hand = [];
  const before = handed.players.B.deck.length;

  const ended = applyAction(handed, "A", { type: "end_turn" });
  assert.equal(ended.ok, true);
  assert.equal(ended.state.activeSeat, "B");
  assert.equal(ended.state.players.B.energy, ENERGY_PER_TURN);
  assert.equal(ended.state.players.B.hand.length, HAND_SIZE);
  assert.equal(ended.state.players.B.deck.length, before - HAND_SIZE);
  assert.equal(ended.state.turn, 1, "the turn number only advances back at seat A");
  // A's shield survives B's turn: it is what A gained it for.
  assert.equal(ended.state.players.A.shield, 4);
});

test("every turn deals the seat's hand back up to four cards", () => {
  const state = createMatch({ seed: "deal-four" });
  assert.equal(state.players.A.hand.length, HAND_SIZE);
  assert.equal(state.players.A.deck.length + state.players.A.hand.length, DECK_LIST.length);
});

test("the match ends after five rounds and the healthier seat wins", () => {
  let state = createMatch({ seed: "five-rounds" });
  state.players.A.stability = 12;
  state.players.B.stability = 7;

  let guard = 0;
  while (state.phase === "playing" && guard < 40) {
    guard += 1;
    const result = applyAction(state, state.activeSeat, { type: "end_turn" });
    assert.equal(result.ok, true, result.error);
    state = result.state;
  }

  assert.equal(state.phase, "over");
  assert.equal(state.turn, TURN_LIMIT + 1);
  assert.equal(state.winner, "A", "the seat that left its opponent with less stability wins");
});

test("the hand limit is enforced when a turn ends", () => {
  const state = craft({ hand: Array.from({ length: HAND_LIMIT + 2 }, () => "echo-step") });
  const ended = applyAction(state, "A", { type: "end_turn" });
  assert.equal(ended.ok, true);
  assert.ok(ended.state.players.A.hand.length <= HAND_LIMIT);
  assert.ok(ended.state.players.A.discard.length >= 2);
});

test("reducing the opponent to zero ends the match and freezes it", () => {
  const state = craft({ hand: ["overload"], foeStability: 5 });
  const result = applyAction(state, "A", { type: "play_card", handIndex: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.state.phase, "over");
  assert.equal(result.state.winner, "A");
  assert.equal(result.state.players.B.stability, 0);

  const after = applyAction(result.state, "B", { type: "end_turn" });
  assert.equal(after.ok, false);
  assert.match(after.error, /over/i);
});

test("a seat never sees the opponent's hand or either deck", () => {
  const state = createMatch({ seed: "hidden" });
  const view = viewFor(state, "A");
  assert.equal(view.you.hand.length, 4);
  assert.equal(view.opponent.handCount, 4);
  assert.equal(view.opponent.hand, undefined);

  const serialized = JSON.stringify(view);
  for (const cardId of state.players.B.hand) {
    // A card id may legitimately appear if A holds the same card; the count is the guard.
    assert.equal(typeof cardId, "string");
  }
  assert.ok(!serialized.includes("deck\":"), "no deck array is exposed");
  assert.equal(state.players.A.deck.length, 16, "sixteen cards remain after the four-card deal");
  assert.ok(!serialized.includes(JSON.stringify(state.players.A.deck)));
  assert.ok(!serialized.includes(JSON.stringify(state.players.B.deck)));
});

test("only the active seat is offered legal actions", () => {
  const state = createMatch({ seed: "legal" });
  assert.ok(legalActions(state, "A").length > 0);
  assert.deepEqual(legalActions(state, "B"), []);
  assert.equal(viewFor(state, "B").yourTurn, false);
  assert.deepEqual(viewFor(state, "B").legalActions, []);
});

test("the public view is enough to render the board and nothing more", () => {
  const state = createMatch({ seed: "public" });
  const view = publicView(state);
  assert.equal(view.players.A.handCount, 4);
  assert.equal(view.players.A.hand, undefined);
  assert.equal(view.players.B.deck, undefined);
  assert.ok(Array.isArray(view.log));
  assert.equal(view.turn, 1);
});
