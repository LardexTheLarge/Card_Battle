/**
 * Card Battle - the page object the assistant and the page's own buttons share.
 *
 * `App.page` owns the one match in this tab. The agents call its operations through
 * site-actions.js; the page's buttons call the same methods, so there is one set of
 * rules and one board.
 *
 * The duel is open information: both hands are public, like a chess board. That is a
 * design choice, not an oversight. Agents can call any action with any arguments, so a
 * per-seat view would let one player read the other's hand by asking for the other
 * seat. Keeping the board public removes that, and the drama stays in the reasoning.
 */

import { CARDS, ENERGY_PER_TURN, HAND_LIMIT, TURN_LIMIT, applyAction, createMatch, openView } from "./engine.js";

const DEFAULT_SEED = "card-battle-1";
const SEED_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;

/** Wraps the engine so the page and the agents act on one match. */
class ArenaPage {
  constructor() {
    this.match = null;
    this.matchNumber = 0;
    this.lastMove = null;
    this.mounted = false;
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  /** Start the first match, seeded from the URL so a shared link replays it. */
  mount() {
    if (this.mounted) return;
    this.mounted = true;
    const fromUrl = readSeedFromUrl();
    this.match = createMatch({ seed: fromUrl || DEFAULT_SEED });
    this.matchNumber = 1;
    this.bindDom();
    this.render();
  }

  /* ---------------------------------------------------------------- */
  /* State                                                             */
  /* ---------------------------------------------------------------- */

  /** The board, both hands, whose turn it is and what that seat may do. */
  getState() {
    if (!this.match) this.match = createMatch({ seed: DEFAULT_SEED });
    const view = openView(this.match);
    return {
      ...view,
      matchNumber: this.matchNumber,
      turnLimit: TURN_LIMIT,
      handLimit: HAND_LIMIT,
      energyPerTurn: ENERGY_PER_TURN,
      cardCatalog: Object.entries(CARDS).map(([cardId, card]) => ({
        cardId,
        name: card.name,
        cost: card.cost,
        text: card.text,
      })),
      lastMove: this.lastMove,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Checks (read-only, no dialog)                                     */
  /* ---------------------------------------------------------------- */

  /**
   * Whether a card play would be accepted, without changing anything.
   * @returns {{ok: true, seat: string, card: object} | {ok: false, reason: string}}
   */
  checkPlayCard(args = {}) {
    if (!this.match) return refuse("There is no match on this page.");
    if (this.match.phase === "over") {
      return refuse("The match is over. Start a new match to play again.");
    }
    if (args.expectedRevision !== this.match.revision) {
      return refuse(staleRevision(this.match, args.expectedRevision));
    }
    const { handIndex } = args;
    if (!Number.isInteger(handIndex)) return refuse("handIndex must be a whole number.");
    const seat = this.match.activeSeat;
    const hand = this.match.players[seat].hand;
    if (handIndex < 0 || handIndex >= hand.length) {
      return refuse(`There is no card at hand index ${handIndex}. ${this.match.players[seat].name} holds ${hand.length} cards.`);
    }
    const card = CARDS[hand[handIndex]];
    const legal = openView(this.match).legalActions.some(
      (action) => action.type === "play_card" && action.handIndex === handIndex,
    );
    if (!legal) {
      return refuse(
        `${this.match.players[seat].name} cannot play ${card.name} now: it costs ${card.cost} energy and ${this.match.players[seat].name} has ${this.match.players[seat].energy}. Channel first, or play another card.`,
      );
    }
    return { ok: true, seat, card };
  }

  /** Whether an end-turn call would be accepted. */
  checkEndTurn(args = {}) {
    if (!this.match) return refuse("There is no match on this page.");
    if (this.match.phase === "over") return refuse("The match is over.");
    if (args.expectedRevision !== this.match.revision) {
      return refuse(staleRevision(this.match, args.expectedRevision));
    }
    return { ok: true, seat: this.match.activeSeat };
  }

  /** Whether a new match would be accepted, and a summary of what it replaces. */
  checkStartMatch(args = {}) {
    if (args.expectedRevision !== this.match?.revision) {
      return refuse(staleRevision(this.match, args.expectedRevision));
    }
    const seed = typeof args.seed === "string" ? args.seed.trim() : "";
    if (!SEED_PATTERN.test(seed)) {
      return refuse(
        "A seed is 1 to 40 letters, digits, spaces, dashes or underscores, starting with a letter or digit.",
      );
    }
    const view = openView(this.match);
    return {
      ok: true,
      seed,
      details: {
        "Current match": `#${this.matchNumber}, turn ${view.turn} of ${TURN_LIMIT}`,
        "Current score": `${view.players.A.name} ${view.players.A.stability} - ${view.players.B.stability} ${view.players.B.name}`,
        "New seed": seed,
      },
    };
  }

  /* ---------------------------------------------------------------- */
  /* Operations (the only code that changes the board)                 */
  /* ---------------------------------------------------------------- */

  /** Play the card at `handIndex` for whichever seat is to move. */
  playCard(args = {}) {
    const check = this.checkPlayCard(args);
    if (!check.ok) return check;
    const result = applyAction(this.match, check.seat, {
      type: "play_card",
      handIndex: args.handIndex,
    });
    if (!result.ok) return refuse(result.error);
    this.match = result.state;
    this.lastMove = {
      seat: check.seat,
      card: check.card.name,
      turn: this.match.turn,
      revision: this.match.revision,
    };
    this.render();
    return {
      ok: true,
      played: check.card.name,
      seat: check.seat,
      revision: this.match.revision,
      board: openView(this.match),
    };
  }

  /** End the active seat's turn. */
  endTurn(args = {}) {
    const check = this.checkEndTurn(args);
    if (!check.ok) return check;
    const result = applyAction(this.match, check.seat, { type: "end_turn" });
    if (!result.ok) return refuse(result.error);
    this.match = result.state;
    this.lastMove = { seat: check.seat, card: "End turn", turn: this.match.turn, revision: this.match.revision };
    this.render();
    return {
      ok: true,
      endedSeat: check.seat,
      revision: this.match.revision,
      board: openView(this.match),
    };
  }

  /** Replace the match with a fresh one from `seed`. Irreversible. */
  startMatch(args = {}) {
    const check = this.checkStartMatch(args);
    if (!check.ok) return check;
    this.match = createMatch({ seed: check.seed });
    this.matchNumber += 1;
    this.lastMove = { seat: null, card: "New match", turn: 1, revision: this.match.revision };
    this.render();
    return {
      ok: true,
      matchNumber: this.matchNumber,
      seed: check.seed,
      revision: this.match.revision,
      board: openView(this.match),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Rendering (page only; never touches the match)                    */
  /* ---------------------------------------------------------------- */

  bindDom() {
    if (typeof document === "undefined") return;
    const form = document.querySelector("#new-match");
    if (form) {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const input = document.querySelector("#new-seed");
        const seed = (input?.value || "card-battle").trim();
        const result = this.startMatch({ seed, expectedRevision: this.match.revision });
        if (!result.ok) {
          const message = document.querySelector("#new-match-message");
          if (message) message.textContent = result.reason;
          return;
        }
        if (input) input.value = "";
        const message = document.querySelector("#new-match-message");
        if (message) message.textContent = `New match from seed "${result.seed}".`;
        writeSeedToUrl(result.seed);
      });
    }
  }

  render() {
    if (typeof document === "undefined" || !this.match) return;
    const view = openView(this.match);
    const board = document.querySelector("#board");
    if (!board) return;

    setText("#match-seed", view.seed);
    setText("#match-turn", `${view.turn} / ${TURN_LIMIT}`);
    setText("#match-number", `#${this.matchNumber}`);

    board.replaceChildren(
      playerPanel(view, "A", this),
      centerColumn(view, this),
      playerPanel(view, "B", this),
    );

    const log = document.querySelector("#match-log");
    if (log) {
      log.replaceChildren(
        ...view.log.map((entry) => {
          const item = document.createElement("li");
          item.textContent = entry.seat ? `${entry.seat}: ${entry.text}` : entry.text;
          return item;
        }),
      );
    }

    const status = document.querySelector("#match-status");
    if (status) {
      if (view.phase === "over") {
        status.textContent =
          view.winner === "draw"
            ? "The match ended in a draw."
            : `${view.players[view.winner].name} won. Start a new match to play again.`;
      } else {
        status.textContent = `${view.players[view.activeSeat].name} is to move on turn ${view.turn}.`;
      }
    }

    if (view.winner) writeSeedToUrl(view.seed);
  }
}

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                   */
/* ------------------------------------------------------------------ */

function playerPanel(view, seat, page) {
  const player = view.players[seat];
  const active = view.activeSeat === seat && view.phase === "playing";

  const panel = element("section", `seat ${active ? "seat-active" : ""}`);
  panel.append(
    element("h2", "", player.name),
    element(
      "p",
      "seat-stats",
      `Stability ${player.stability} / 20 · Shield ${player.shield} · Energy ${player.energy}`,
    ),
  );

  const bar = element("div", "stability-bar");
  const fill = element("div", "stability-fill");
  fill.style.width = `${Math.max(0, Math.min(100, (player.stability / 20) * 100))}%`;
  bar.append(fill);
  panel.append(bar);

  const hand = element("div", "hand");
  player.hand.forEach((card, handIndex) => {
    const cardEl = element("article", "card");
    cardEl.append(
      element("h3", "", card.name),
      element("p", "card-cost", `${card.cost} energy`),
      element("p", "card-text", card.text),
    );
    if (active && view.phase === "playing") {
      const button = element("button", "card-play", `Play ${card.name}`);
      button.type = "button";
      button.addEventListener("click", () => {
        const result = page.playCard({ handIndex, expectedRevision: page.match.revision });
        announce(result, `${card.name} played.`);
      });
      cardEl.append(button);
    }
    hand.append(cardEl);
  });
  if (player.hand.length === 0) hand.append(element("p", "hand-empty", "No cards in hand."));
  panel.append(hand);

  panel.append(
    element(
      "p",
      "seat-piles",
      `Deck ${player.deckCount} · Discard ${player.discardCount} · Hand ${player.handCount}`,
    ),
  );
  return panel;
}

function centerColumn(view, page) {
  const column = element("section", "centre");
  const legal = view.legalActions;

  if (view.phase === "playing" && legal.some((action) => action.type === "end_turn")) {
    const endButton = element("button", "end-turn", `End ${view.players[view.activeSeat].name}'s turn`);
    endButton.type = "button";
    endButton.addEventListener("click", () => {
      const result = page.endTurn({ expectedRevision: page.match.revision });
      announce(result, "Turn ended.");
    });
    column.append(endButton);

    const channel = legal.find((action) => action.type === "channel");
    if (channel) {
      const channelButton = element("button", "channel", "Channel 1 energy");
      channelButton.type = "button";
      channelButton.addEventListener("click", () => {
        // Channel goes through the engine directly: it is a legal action the page's own
        // buttons may take, and the agents get it from their legal action list.
        const state = page.match;
        const result = applyAction(state, state.activeSeat, { type: "channel" });
        if (!result.ok) {
          announce(result, "");
          return;
        }
        page.match = result.state;
        page.render();
      });
      column.append(channelButton);
    }
  }

  if (view.phase === "over") {
    const banner = element("p", "board-over", view.winner === "draw" ? "Draw." : `${view.players[view.winner].name} wins.`);
    column.append(banner);
  }

  const status = element("p", "board-status", "");
  status.id = "match-status";
  column.append(status);

  const move = view.lastMove
    ? `Last: ${view.lastMove.seat || "table"} played ${view.lastMove.card} (revision ${view.lastMove.revision}).`
    : "No moves yet.";
  column.append(element("p", "board-last", move));
  return column;
}

function announce(result, successText) {
  if (typeof document === "undefined") return;
  const target = document.querySelector("#match-message");
  if (!target) return;
  target.textContent = result && result.ok ? successText : (result && result.reason) || "That move was refused.";
}

function setText(selector, text) {
  const node = document.querySelector(selector);
  if (node) node.textContent = text;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ------------------------------------------------------------------ */
/* URL and refusals                                                    */
/* ------------------------------------------------------------------ */

function readSeedFromUrl() {
  if (typeof window === "undefined") return null;
  const seed = new URL(window.location.href).searchParams.get("seed");
  return seed && SEED_PATTERN.test(seed) ? seed : null;
}

function writeSeedToUrl(seed) {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.set("seed", seed);
  window.history.replaceState(null, "", url);
}

function refuse(reason) {
  return { ok: false, reason };
}

function staleRevision(match, expected) {
  const current = match ? match.revision : 0;
  return `The board changed: you read revision ${expected ?? "nothing"}, and it is now revision ${current}. Read the arena state again in this turn, then play.`;
}

/** The exported page object, as site-actions.js and site.js expect. */
export class App {
  static page = new ArenaPage();
}

if (typeof window !== "undefined") {
  App.page.mount();
}
