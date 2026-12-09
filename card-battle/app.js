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
import { centerColumn, playerPanel } from "./card-ui.js";
import { postFeed } from "./feed.js";

const DEFAULT_SEED = "card-battle-1";
const SEED_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;

/** Wraps the engine so the page and the agents act on one match. */
class ArenaPage {
  constructor() {
    this.match = null;
    this.matchNumber = 0;
    this.lastMove = null;
    this.lastStatus = null;
    this.mounted = false;
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  /** Start the match, seeded from the URL the setup page opened. */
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
    return { ok: true, seat, card, cardId: hand[handIndex] };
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
      cardId: check.cardId,
      cost: check.card.cost,
      text: check.card.text,
      turn: this.match.turn,
      revision: this.match.revision,
    };
    postFeed(check.seat.toLowerCase(), `plays ${check.card.name}.`);
    this.render();
    return {
      ok: true,
      played: check.card.name,
      seat: check.seat,
      revision: this.match.revision,
      board: openView(this.match),
    };
  }

  /**
   * Play a card dropped on the middle plate. The payload carries the seat and revision
   * the card was lifted from, so a drop after the board moved is refused instead of
   * being applied to whatever card now sits at that index.
   */
  dropCard(args = {}) {
    if (!this.match) return refuse("There is no match on this page.");
    if (this.match.phase === "over") return refuse("The match is over. Start a new match to play again.");
    if (args.seat !== this.match.activeSeat) {
      return refuse(`It is ${this.match.players[this.match.activeSeat].name}'s turn.`);
    }
    if (args.revision !== this.match.revision) {
      return refuse(staleRevision(this.match, args.revision));
    }
    return this.playCard({ handIndex: args.handIndex, expectedRevision: this.match.revision });
  }

  /** End the active seat's turn. */
  endTurn(args = {}) {
    const check = this.checkEndTurn(args);
    if (!check.ok) return check;
    const result = applyAction(this.match, check.seat, { type: "end_turn" });
    if (!result.ok) return refuse(result.error);
    this.match = result.state;
    this.lastMove = null;
    this.render();
    return {
      ok: true,
      endedSeat: check.seat,
      revision: this.match.revision,
      board: openView(this.match),
    };
  }

  /**
   * Take one energy this turn. The seat agents use it from their legal action list;
   * the page no longer has a button for it.
   */
  channel() {
    if (!this.match) return refuse("There is no match on this page.");
    if (this.match.phase === "over") return refuse("The match is over.");
    const result = applyAction(this.match, this.match.activeSeat, { type: "channel" });
    if (!result.ok) return refuse(result.error);
    this.match = result.state;
    this.render();
    return { ok: true, revision: this.match.revision, board: openView(this.match) };
  }

  /** Replace the match with a fresh one from `seed`. Irreversible. */
  startMatch(args = {}) {
    const check = this.checkStartMatch(args);
    if (!check.ok) return check;
    this.match = createMatch({ seed: check.seed });
    this.matchNumber += 1;
    this.lastMove = null;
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
    const endButton = document.querySelector("#end-turn");
    if (endButton) {
      endButton.addEventListener("click", () => {
        const result = this.endTurn({ expectedRevision: this.match.revision });
        if (!result.ok) this.announce(result, "");
      });
    }
  }

  render() {
    if (typeof document === "undefined" || !this.match) return;
    const view = openView(this.match);
    const board = document.querySelector("#board");
    if (!board) return;

    // The turn number ticks past the limit when the last round closes; show the limit.
    setText("#match-turn", `${Math.min(view.turn, TURN_LIMIT)} / ${TURN_LIMIT}`);

    const table = { ...view, lastMove: this.lastMove, turnLimit: TURN_LIMIT };
    board.replaceChildren(
      playerPanel(table, "A", this),
      centerColumn(table, this),
      playerPanel(table, "B", this),
    );

    const log = document.querySelector("#match-log");
    if (log) {
      log.replaceChildren(
        ...view.log.map((entry) => {
          const item = document.createElement("li");
          const seat = entry.seat === "A" || entry.seat === "B" ? entry.seat.toLowerCase() : "gm";
          item.className = `log-line log-${seat}`;
          const who = entry.seat ? view.players[entry.seat].name : "Table";
          let text = entry.text;
          if (entry.seat && text.startsWith(who)) text = text.slice(who.length).trim();
          item.append(el("span", "log-who", who), el("span", "log-text", text));
          return item;
        }),
      );
    }

    // The turn line lives in the chat, so it is written once per change, not per render.
    const status =
      view.phase === "over"
        ? view.winner === "draw"
          ? "The match ended in a draw."
          : `${view.players[view.winner].name} won.`
        : `${view.players[view.activeSeat].name} to move · turn ${Math.min(view.turn, TURN_LIMIT)} of ${TURN_LIMIT}`;
    if (status !== this.lastStatus) {
      this.lastStatus = status;
      postFeed("gm", status);
    }

    const endButton = document.querySelector("#end-turn");
    endButton?.toggleAttribute("disabled", view.phase === "over");

    if (view.phase === "over") writeSeedToUrl(view.seed);
  }

  /** Report what a board button did in the page's message line. */
  announce(result, successText) {
    announce(result, successText);
  }
}

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                   */
/* ------------------------------------------------------------------ */

function announce(result, successText) {
  postFeed("gm", result && result.ok ? successText : (result && result.reason) || "That move was refused.");
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setText(selector, text) {
  const node = document.querySelector(selector);
  if (node) node.textContent = text;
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
