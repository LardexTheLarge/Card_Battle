// Mounts the assistant inside Card Battle. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from templates/assistant-section.html.
import { App } from "./app.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action, it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /** The first chat message once the visitor has a key. */
  static GREETING =
    "I run the Card Battle table. Both seats are agents: I hand each turn to that seat's agent, then tell you what it played and why. Ask me to explain a card or to start a new match.";

  /**
   * The confirmation dialog's words for each irreversible action. A card play is a
   * visible, repeatable move, so it needs no dialog; resetting the table discards a
   * match in progress, so it does.
   */
  static DIALOGS = {
    start_match: {
      title: "Start a new match?",
      sentence: "This discards the match in progress and shuffles a fresh one from this seed.",
      confirm: "Start the new match",
      decline: "Keep this match",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      AssistantMount.needsKey = needsKey;
      if (needsKey) {
        // The runtime's own setup text points at settings this page does not have.
        AssistantMount.replaceGreeting(
          "No AI provider key is saved in this browser, so the agents cannot play. Open setup to add a key and start a match.",
        );
        AssistantMount.fail("No AI provider key is saved in this browser, so the agents cannot play.");
      } else {
        status.textContent = "Agents connected to this table.";
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      AssistantMount.fail("The agents could not load, so this match cannot start.");
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /** Show the table's blocking error line with a link back to setup. */
  static fail(message) {
    const status = document.querySelector("#assistant-status");
    if (status) status.textContent = "The agents are not running.";
    const box = document.querySelector("#agent-error");
    if (!box) return;
    box.hidden = false;
    box.textContent = "";
    const link = document.createElement("a");
    link.href = "index.html";
    link.textContent = "Open setup.";
    box.append(document.createTextNode(`${message} `), link);
  }

  /** Replace the runtime's general first chat message with GREETING. */
  static greet() {
    AssistantMount.replaceGreeting(AssistantMount.GREETING);
  }

  /** Replace the runtime's first chat message with this page's own words. */
  static replaceGreeting(text) {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = text;
  }

  /**
   * Ask the visitor to confirm actions before they run. This page's irreversible
   * actions get this page's dialog; anything else gets the runtime's own.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(
            `Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`,
          );
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /** Ask the visitor, with the runtime's consent card, whether to contact a partner. */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /** Name the newest consent card after its title, for screen readers. */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /** Work out what the dialog says for one action. */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action from the page's own read-only
   * check, so no rule is copied here. When the check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   */
  static reviewDetails(action, args) {
    if (action === "start_match") {
      const check = App.page.checkStartMatch(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return check.details;
    }
    return {};
  }

  /** Open the confirmation dialog. */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /** Remove the closed dialog and report the visitor's choice. */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /** Put focus back in the chat input when a dialog left it on the page body. */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

/**
 * Plays the match without waiting to be asked.
 *
 * The setup page opens the table with ?play=1. From then on each turn is handed to
 * the arena master, which delegates it to the seat whose turn it is. The loop stops
 * when the match ends, the agents stop making progress, or the move or time budget
 * runs out, and says which.
 */
class AutoPlay {
  static MAX_MOVES = 20;
  static TIME_BUDGET_MS = 8 * 60 * 1000;

  static async start() {
    const root = document.querySelector("#agent-app");
    const run = root && root.__nsRunTurn;
    if (typeof run !== "function") {
      return AutoPlay.stop("The agents did not attach to this table.");
    }

    const deadline = Date.now() + AutoPlay.TIME_BUDGET_MS;
    let stalled = 0;

    AutoPlay.clear();
    AutoPlay.note("The agents are taking the seats…");

    for (let move = 0; move < AutoPlay.MAX_MOVES; move += 1) {
      if (Date.now() > deadline) {
        AutoPlay.note("The table paused the agents after their time budget ran out. Ask the arena master to continue the match.");
        return;
      }

      const before = App.page.getState();
      if (before.phase === "over") return AutoPlay.finish(before);

      const seat = before.players[before.activeSeat];
      AutoPlay.note(`Agents playing — turn ${before.turn} of ${before.turnLimit}. ${seat.name} to move.`);

      let ran = false;
      try {
        ran = await run(AutoPlay.prompt(before, seat));
      } catch (error) {
        console.error("Auto-play turn failed", error);
      }
      if (!ran) return AutoPlay.stop("The agents could not take a turn.");

      const after = App.page.getState();
      if (after.phase === "over") return AutoPlay.finish(after);

      if (after.revision === before.revision) {
        stalled += 1;
        if (stalled >= 2) {
          return AutoPlay.stop("The agents stopped without moving. Their last message says why.");
        }
      } else {
        stalled = 0;
      }
    }

    AutoPlay.note(`The table paused the agents after ${AutoPlay.MAX_MOVES} moves. Ask the arena master to continue the match.`);
  }

  /** Hide an earlier failure now that the table is running again. */
  static clear() {
    const box = document.querySelector("#agent-error");
    if (box) {
      box.hidden = true;
      box.textContent = "";
    }
    const status = document.querySelector("#assistant-status");
    if (status) status.textContent = "Agents connected to this table.";
  }

  /** One seat's turn, written for the arena master. */
  static prompt(view, seat) {
    return [
      `Turn ${view.turn} of ${view.turnLimit}. ${seat.name} is to move.`,
      `Take ${seat.name}'s turn now with that seat's agent: read the board, play the best legal card or cards, then end the turn.`,
      "Do not start a new match. Reply with the card played, the score and whose turn it is.",
    ].join(" ");
  }

  static finish(view) {
    const result =
      view.winner === "draw"
        ? "The match ended in a draw."
        : `${view.players[view.winner].name} won the match.`;
    AutoPlay.note(result);
  }

  /** Stop, and say plainly that the agents are not running and where to fix it. */
  static stop(message) {
    AutoPlay.note(`Agents stopped. ${message}`);
    AssistantMount.fail(message);
  }

  static note(text) {
    const target = document.querySelector("#match-message");
    if (target) target.textContent = text;
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  const engine = await AssistantMount.start();
  const play = new URLSearchParams(window.location.search).get("play") === "1";
  if (engine && play && !AssistantMount.needsKey) AutoPlay.start();
}
