/**
 * Card Battle - deterministic game engine.
 *
 * Rules live here and only here. Agents (and humans) propose actions; this module
 * decides whether an action is legal and what it does. Every function is pure:
 * `applyAction` never mutates the state it is given, and returns a new state.
 *
 * The only source of randomness is a seeded PRNG whose cursor is part of the state,
 * so a (seed, action list) pair always replays to the same match.
 */

export const STABILITY_MAX = 20;
export const ENERGY_PER_TURN = 3;
/** Cards in hand at the start of a turn: the hand is topped back up to this. */
export const HAND_SIZE = 4;
/** No seat ever holds more than one turn's worth of cards. */
export const HAND_LIMIT = HAND_SIZE;
/** Rounds. Both seats move in each round, so the fifth round is the last. */
export const TURN_LIMIT = 5;

/** Card definitions. Ids are the wire format; names and text are what players see. */
export const CARDS = {
  "spark-lance": {
    name: "Spark Lance",
    cost: 1,
    text: "Deal 3 damage.",
    effect: { kind: "damage", amount: 3 },
  },
  bulwark: {
    name: "Bulwark",
    cost: 1,
    text: "Gain 4 shield.",
    effect: { kind: "shield", amount: 4 },
  },
  mend: {
    name: "Mend",
    cost: 1,
    text: "Restore 3 stability.",
    effect: { kind: "heal", amount: 3 },
  },
  overload: {
    name: "Overload",
    cost: 2,
    text: "Deal 6 damage.",
    effect: { kind: "damage", amount: 6 },
  },
  fracture: {
    name: "Fracture",
    cost: 2,
    text: "Deal 4 damage that ignores shield.",
    effect: { kind: "damage", amount: 4, pierce: true },
  },
  "aegis-ward": {
    name: "Aegis Ward",
    cost: 2,
    text: "Gain 7 shield.",
    effect: { kind: "shield", amount: 7 },
  },
  siphon: {
    name: "Siphon",
    cost: 2,
    text: "Deal 3 damage and restore 3 stability.",
    effect: { kind: "drain", damage: 3, heal: 3 },
  },
  "echo-step": {
    name: "Echo Step",
    cost: 0,
    text: "Draw a card.",
    effect: { kind: "draw", amount: 1 },
  },
  "ember-whip": {
    name: "Ember Whip",
    cost: 1,
    text: "Deal 2 damage.",
    effect: { kind: "damage", amount: 2 },
  },
  "iron-verdict": {
    name: "Iron Verdict",
    cost: 3,
    text: "Deal 9 damage.",
    effect: { kind: "damage", amount: 9 },
  },
  "veil-of-thorns": {
    name: "Veil of Thorns",
    cost: 3,
    text: "Gain 10 shield.",
    effect: { kind: "shield", amount: 10 },
  },
  "second-wind": {
    name: "Second Wind",
    cost: 2,
    text: "Restore 6 stability.",
    effect: { kind: "heal", amount: 6 },
  },
};

/** Both seats play the same twenty-card list, so neither seat is favoured. */
export const DECK_LIST = Object.freeze([
  "spark-lance",
  "spark-lance",
  "spark-lance",
  "ember-whip",
  "ember-whip",
  "ember-whip",
  "bulwark",
  "bulwark",
  "mend",
  "mend",
  "overload",
  "overload",
  "fracture",
  "fracture",
  "aegis-ward",
  "iron-verdict",
  "siphon",
  "veil-of-thorns",
  "second-wind",
  "echo-step",
]);

export const SEATS = Object.freeze(["A", "B"]);

/* ------------------------------------------------------------------ */
/* Seeded random                                                       */
/* ------------------------------------------------------------------ */

function hashSeed(seed) {
  const text = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // Never hand mulberry32 a zero state.
  return (h || 0x9e3779b9) >>> 0;
}

/**
 * A PRNG bound to `state.rngState`. Call `commit()` once the caller is finished so
 * the cursor moves with the state; without it, a reshuffle would repeat.
 */
function rngFor(state) {
  let s = state.rngState >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    commit() {
      state.rngState = s >>> 0;
    },
    shuffle(items) {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
  };
}

/* ------------------------------------------------------------------ */
/* State                                                              */
/* ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function newPlayer(seat, name) {
  return {
    seat,
    name,
    stability: STABILITY_MAX,
    shield: 0,
    energy: ENERGY_PER_TURN,
    hand: [],
    deck: [],
    discard: [],
    channeledThisTurn: false,
  };
}

/**
 * Create a match.
 * @param {{seed?: string|number, names?: Record<"A"|"B", string>}} options
 */
export function createMatch(options = {}) {
  const seed = options.seed === undefined ? "card-battle" : String(options.seed);
  const names = options.names || {};
  const state = {
    version: 1,
    seed,
    rngState: hashSeed(seed),
    revision: 0,
    turn: 1,
    activeSeat: "A",
    phase: "playing",
    winner: null,
    players: {
      A: newPlayer("A", names.A || "Player A"),
      B: newPlayer("B", names.B || "Player B"),
    },
    log: [],
  };

  const rng = rngFor(state);
  for (const seat of SEATS) {
    const player = state.players[seat];
    player.deck = rng.shuffle(DECK_LIST);
    drawToHand(state, seat);
  }
  rng.commit();

  pushLog(state, null, `Match starts. Seed ${seed}. ${state.players.A.name} moves first.`);
  // Opening hands are part of the printed state but not the log, to keep it short.
  state.revision = 1;
  return state;
}

function pushLog(state, seat, text) {
  state.log.push({ turn: state.turn, seat, text });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

function opponentOf(seat) {
  return seat === "A" ? "B" : "A";
}

/** Draw one card for `seat`. Returns the card id, or null when nothing is left. */
function drawCard(state, seat) {
  const player = state.players[seat];
  if (player.hand.length >= HAND_LIMIT) return null;
  if (player.deck.length === 0) {
    if (player.discard.length === 0) return null;
    const rng = rngFor(state);
    player.deck = rng.shuffle(player.discard);
    player.discard = [];
    rng.commit();
  }
  const cardId = player.deck.shift();
  player.hand.push(cardId);
  return cardId;
}

/**
 * Top `seat`'s hand back up to `HAND_SIZE`, drawing from the deck (and reshuffling the
 * discard pile when it runs dry). Returns how many cards were drawn.
 */
function drawToHand(state, seat) {
  let drawn = 0;
  while (state.players[seat].hand.length < HAND_SIZE) {
    if (drawCard(state, seat) === null) break;
    drawn += 1;
  }
  return drawn;
}

function discardFromHand(state, seat, handIndex) {
  const player = state.players[seat];
  const [cardId] = player.hand.splice(handIndex, 1);
  player.discard.push(cardId);
  return cardId;
}

/* ------------------------------------------------------------------ */
/* Damage and win conditions                                          */
/* ------------------------------------------------------------------ */

function dealDamage(state, targetSeat, amount, { pierce = false } = {}) {
  const target = state.players[targetSeat];
  let remaining = amount;
  if (!pierce && target.shield > 0) {
    const absorbed = Math.min(target.shield, remaining);
    target.shield -= absorbed;
    remaining -= absorbed;
  }
  if (remaining > 0) {
    target.stability = Math.max(0, target.stability - remaining);
  }
  // The damage that reached stability; shield absorbed the rest.
  return remaining;
}

function heal(state, seat, amount) {
  const player = state.players[seat];
  const before = player.stability;
  player.stability = Math.min(STABILITY_MAX, player.stability + amount);
  return player.stability - before;
}

function checkEnd(state) {
  if (state.phase === "over") return;
  const a = state.players.A.stability;
  const b = state.players.B.stability;
  if (a <= 0 && b <= 0) {
    state.phase = "over";
    state.winner = "draw";
  } else if (a <= 0) {
    state.phase = "over";
    state.winner = "B";
  } else if (b <= 0) {
    state.phase = "over";
    state.winner = "A";
  } else if (state.turn > TURN_LIMIT) {
    // The fifth round is the last: the seat that left its opponent with less stability
    // takes the match. Equal stability is a draw.
    state.phase = "over";
    state.winner = a === b ? "draw" : a > b ? "A" : "B";
  }
  if (state.phase === "over") {
    const line =
      state.winner === "draw"
        ? "The match ends in a draw."
        : `${state.players[state.winner].name} wins.`;
    pushLog(state, null, line);
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                            */
/* ------------------------------------------------------------------ */

/** A refusal: nothing changed, and the caller learns why. */
function refuse(reason) {
  return { ok: false, error: reason };
}

/**
 * Every action the active seat may take right now.
 * Indexes are hand positions, which is what the action wire format uses.
 */
export function legalActions(state, seat) {
  if (state.phase === "over") return [];
  if (seat !== state.activeSeat) return [];
  const player = state.players[seat];
  const actions = [];

  player.hand.forEach((cardId, handIndex) => {
    const card = CARDS[cardId];
    if (card && card.cost <= player.energy) {
      actions.push({
        type: "play_card",
        handIndex,
        cardId,
        name: card.name,
        cost: card.cost,
        text: card.text,
      });
    }
  });

  if (!player.channeledThisTurn) {
    actions.push({
      type: "channel",
      name: "Channel",
      cost: 0,
      text: "Gain 1 energy this turn. Once per turn.",
    });
  }

  actions.push({ type: "end_turn", name: "End turn", cost: 0, text: "Pass to the opponent." });
  return actions;
}

/** True when `action` appears in `legalActions` (by type and hand index). */
export function isLegal(state, seat, action) {
  return legalActions(state, seat).some((candidate) => {
    if (candidate.type !== action.type) return false;
    if (candidate.type === "play_card") return candidate.handIndex === action.handIndex;
    return true;
  });
}

function applyPlayCard(state, seat, action) {
  const player = state.players[seat];
  const handIndex = action.handIndex;
  if (!Number.isInteger(handIndex) || handIndex < 0 || handIndex >= player.hand.length) {
    return refuse(`There is no card at hand index ${handIndex}.`);
  }
  const cardId = player.hand[handIndex];
  const card = CARDS[cardId];
  if (!card) return refuse(`Unknown card "${cardId}".`);
  if (card.cost > player.energy) {
    return refuse(`${card.name} costs ${card.cost} energy; you have ${player.energy}.`);
  }

  player.energy -= card.cost;
  const lines = [`${player.name} plays ${card.name}.`];
  const effect = card.effect;
  const foe = opponentOf(seat);

  if (effect.kind === "damage" || effect.kind === "drain") {
    const dealt = dealDamage(state, foe, effect.amount || effect.damage, {
      pierce: Boolean(effect.pierce),
    });
    lines.push(
      `${state.players[foe].name} takes ${dealt} damage${effect.pierce ? " through shield" : ""}.`,
    );
  }
  if (effect.kind === "heal" || effect.kind === "drain") {
    const healed = heal(state, seat, effect.amount || effect.heal);
    if (healed > 0) lines.push(`${player.name} restores ${healed} stability.`);
  }
  if (effect.kind === "shield") {
    player.shield += effect.amount;
    lines.push(`${player.name} gains ${effect.amount} shield (${player.shield} total).`);
  }
  if (effect.kind === "draw") {
    for (let i = 0; i < effect.amount; i += 1) {
      const drawn = drawCard(state, seat);
      if (!drawn) lines.push(`${player.name} has no card left to draw.`);
    }
  }

  discardFromHand(state, seat, handIndex);
  lines.forEach((line) => pushLog(state, seat, line));
  checkEnd(state);
  return { ok: true, state };
}

function applyChannel(state, seat) {
  const player = state.players[seat];
  if (player.channeledThisTurn) return refuse("You can channel only once per turn.");
  player.energy += 1;
  player.channeledThisTurn = true;
  pushLog(state, seat, `${player.name} channels 1 energy (${player.energy} total).`);
  return { ok: true, state };
}

function applyEndTurn(state, seat) {
  const player = state.players[seat];
  pushLog(state, seat, `${player.name} ends the turn.`);

  // Hand limit: the oldest cards beyond the limit are discarded at end of turn.
  while (player.hand.length > HAND_LIMIT) {
    const dropped = player.hand.shift();
    player.discard.push(dropped);
    pushLog(state, seat, `${player.name} discards ${CARDS[dropped].name} (hand limit).`);
  }

  if (state.phase === "over") return { ok: true, state };

  state.activeSeat = opponentOf(seat);
  // A turn is a round: both seats move, so the number only advances back at seat A.
  if (state.activeSeat === SEATS[0]) state.turn += 1;
  const next = state.players[state.activeSeat];
  next.energy = ENERGY_PER_TURN;
  next.channeledThisTurn = false;
  // Shield does not persist across the opponent's turn.
  next.shield = 0;
  const drawn = drawToHand(state, state.activeSeat);
  pushLog(
    state,
    null,
    `Turn ${state.turn}: ${next.name} draws ${drawn} card${drawn === 1 ? "" : "s"} and has ${next.energy} energy.`,
  );
  checkEnd(state);
  return { ok: true, state };
}

/**
 * Apply one action for `seat`.
 * @returns {{ok: true, state: object} | {ok: false, error: string}}
 */
export function applyAction(state, seat, action) {
  if (!SEATS.includes(seat)) return refuse(`Unknown seat "${seat}".`);
  if (!action || typeof action !== "object") return refuse("An action object is required.");
  if (state.phase === "over") return refuse("The match is over.");

  // Validate against the legal set before touching a copy, so a refusal costs nothing.
  if (!isLegal(state, seat, action)) {
    if (seat !== state.activeSeat) return refuse(`It is ${state.players[state.activeSeat].name}'s turn.`);
    if (action.type === "play_card") {
      return refuse("That card cannot be played: wrong index or not enough energy.");
    }
    return refuse(`"${action.type}" is not available.`);
  }

  const next = clone(state);
  let result;
  if (action.type === "play_card") result = applyPlayCard(next, seat, action);
  else if (action.type === "channel") result = applyChannel(next, seat);
  else if (action.type === "end_turn") result = applyEndTurn(next, seat);
  else return refuse(`"${action.type}" is not available.`);

  if (!result.ok) return result;
  next.revision = state.revision + 1;
  return { ok: true, state: next };
}

/* ------------------------------------------------------------------ */
/* Views                                                              */
/* ------------------------------------------------------------------ */

/**
 * What `seat` is allowed to see. The opponent's hand, both decks and both discard
 * piles stay hidden: an agent must not be able to read the future.
 */
export function viewFor(state, seat) {
  const self = state.players[seat];
  const foeSeat = opponentOf(seat);
  const foe = state.players[foeSeat];
  return {
    revision: state.revision,
    seed: state.seed,
    turn: state.turn,
    activeSeat: state.activeSeat,
    phase: state.phase,
    winner: state.winner,
    yourSeat: seat,
    yourTurn: state.activeSeat === seat && state.phase === "playing",
    you: {
      name: self.name,
      stability: self.stability,
      shield: self.shield,
      energy: self.energy,
      hand: self.hand.map((cardId) => ({
        cardId,
        name: CARDS[cardId].name,
        cost: CARDS[cardId].cost,
        text: CARDS[cardId].text,
      })),
      deckCount: self.deck.length,
      discardCount: self.discard.length,
    },
    opponent: {
      name: foe.name,
      stability: foe.stability,
      shield: foe.shield,
      energy: foe.energy,
      handCount: foe.hand.length,
      deckCount: foe.deck.length,
      discardCount: foe.discard.length,
    },
    legalActions: legalActions(state, seat),
    recentLog: state.log.slice(-12),
  };
}

/**
 * The whole match, both hands included.
 *
 * Card Battle is an open-information duel: the page and every agent see the same board.
 * Agents can call any action with any argument, so a seat-scoped view would let one
 * player read the other's hand; nothing is hidden instead.
 */
export function openView(state) {
  return {
    revision: state.revision,
    seed: state.seed,
    turn: state.turn,
    activeSeat: state.activeSeat,
    phase: state.phase,
    winner: state.winner,
    openInformation: true,
    players: {
      A: openPlayer(state.players.A),
      B: openPlayer(state.players.B),
    },
    legalActions: state.phase === "over" ? [] : legalActions(state, state.activeSeat),
    log: state.log.slice(-24),
  };
}

function openPlayer(player) {
  return {
    ...summarize(player),
    hand: player.hand.map((cardId) => ({
      cardId,
      name: CARDS[cardId].name,
      cost: CARDS[cardId].cost,
      text: CARDS[cardId].text,
    })),
  };
}

/** The public board both sides (and spectators) may see. */
export function publicView(state) {
  return {
    revision: state.revision,
    seed: state.seed,
    turn: state.turn,
    activeSeat: state.activeSeat,
    phase: state.phase,
    winner: state.winner,
    players: {
      A: summarize(state.players.A),
      B: summarize(state.players.B),
    },
    log: state.log.slice(-24),
  };
}

function summarize(player) {
  return {
    name: player.name,
    stability: player.stability,
    shield: player.shield,
    energy: player.energy,
    handCount: player.hand.length,
    deckCount: player.deck.length,
    discardCount: player.discard.length,
  };
}
