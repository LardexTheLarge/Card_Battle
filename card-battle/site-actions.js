// Registers Card Battle's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action wraps a method on App.page, the same one the page's own buttons call.
// The rules stay in engine.js; nothing here decides what is legal.
import { App } from "./app.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.arenaStateAction());
    actions.register(SiteActions.playCardAction());
    actions.register(SiteActions.endTurnAction());
    actions.register(SiteActions.startMatchAction());
  }

  /* ---------------------------------------------------------------- */
  /* Read                                                              */
  /* ---------------------------------------------------------------- */

  static arenaStateAction() {
    return {
      name: "get_arena_state",
      description:
        "Read the whole match: both players' stability, shield, energy and hand, whose turn it is, the turn number, the recent log and the legal actions for the seat that is to move. The duel is open information. Call it before any move and again in each turn that needs it: the other player and the page's own buttons also change the board, and results from earlier turns are not kept. Returns revision; pass that revision to every move.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.arenaState,
    };
  }

  /**
   * The match as plain JSON. Both hands are included on purpose: the duel is open.
   */
  static arenaState() {
    return App.page.getState();
  }

  /* ---------------------------------------------------------------- */
  /* Moves                                                             */
  /* ---------------------------------------------------------------- */

  static playCardAction() {
    return {
      name: "play_card",
      description:
        "Play one card from the hand of the seat that is to move, by its handIndex in website_get_arena_state. Only the cards listed in that read's legalActions can be played: a card costs energy, and the turn's energy is also in the read. Returns the played card, the new revision and the board, or ok false with a reason and nothing changed. Does not end the turn; call website_end_turn after the last card you want to play.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["handIndex", "expectedRevision"],
        properties: {
          handIndex: {
            type: "integer",
            minimum: 0,
            maximum: 20,
            description: "Position of the card in the active seat's hand, from website_get_arena_state.",
          },
          expectedRevision: {
            type: "integer",
            minimum: 0,
            description:
              "The revision from the newest website_get_arena_state in this turn, or from a move made after it. A stale value is refused.",
          },
        },
      },
      execute: SiteActions.playCard,
    };
  }

  static playCard(args) {
    return App.page.playCard(args);
  }

  static endTurnAction() {
    return {
      name: "end_turn",
      description:
        "End the turn of the seat that is to move. The opponent then draws, gets a full energy bar and may move. Call it when the seat has no useful card left to play or wants to save energy. Returns the new revision and the board, or ok false with a reason and nothing changed.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRevision"],
        properties: {
          expectedRevision: {
            type: "integer",
            minimum: 0,
            description:
              "The revision from the newest website_get_arena_state in this turn, or from a move made after it. A stale value is refused.",
          },
        },
      },
      execute: SiteActions.endTurn,
    };
  }

  static endTurn(args) {
    return App.page.endTurn(args);
  }

  /* ---------------------------------------------------------------- */
  /* Irreversible                                                      */
  /* ---------------------------------------------------------------- */

  static startMatchAction() {
    return {
      name: "start_match",
      description:
        "Discard the current match and start a new one from a seed the visitor chooses. The seed decides the shuffle, so the same seed always replays the same match; put it in the reply so the visitor can replay it. Ask the visitor for the seed first. In the turn you call it, first call website_get_arena_state for its revision. The browser asks the visitor to confirm. Returns the new match number, the seed and the board.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["seed", "expectedRevision"],
        properties: {
          seed: {
            type: "string",
            minLength: 1,
            maxLength: 40,
            description:
              "A short word or number the visitor chose, such as \"ember-7\". Letters, digits, spaces, dashes and underscores.",
          },
          expectedRevision: {
            type: "integer",
            minimum: 0,
            description: "The revision from website_get_arena_state in this turn.",
          },
        },
      },
      execute: SiteActions.startMatch,
    };
  }

  static startMatch(args) {
    return App.page.startMatch(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
