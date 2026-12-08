/**
 * Card Battle - the board's card and seat rendering.
 *
 * The table borrows the language of a real trading-card simulator: a battlefield
 * plate in the middle, each seat's hand fanned across its own half of the table,
 * and piles stacked at the corner of the plate.
 *
 * Every card is drawn as a framed trading card: a cost gem, a domain mark, a name plate,
 * a rules box and a footer. Cards carry no art: the name, cost and rules are the card.
 * A playable card is dragged from the hand onto the middle plate to play it.
 */

/**
 * The art, domain and type printed on each card. Ids match engine.js.
 * `domain` picks the frame colour; `number` is the printed collector number.
 */
export const CARD_META = {
  "spark-lance": { domain: "ember", type: "Evocation", sigil: "✦", number: "001" },
  bulwark: { domain: "ward", type: "Warding", sigil: "❖", number: "002" },
  mend: { domain: "verdant", type: "Restoration", sigil: "❧", number: "003" },
  overload: { domain: "ember", type: "Cataclysm", sigil: "✹", number: "004" },
  fracture: { domain: "void", type: "Sundering", sigil: "◈", number: "005" },
  "aegis-ward": { domain: "ward", type: "Aegis", sigil: "❖", number: "006" },
  siphon: { domain: "blood", type: "Leechcraft", sigil: "❂", number: "007" },
  "echo-step": { domain: "frost", type: "Illusion", sigil: "✧", number: "008" },
  "ember-whip": { domain: "ember", type: "Evocation", sigil: "✦", number: "009" },
  "iron-verdict": { domain: "void", type: "Judgement", sigil: "◈", number: "010" },
  "veil-of-thorns": { domain: "ward", type: "Warding", sigil: "❖", number: "011" },
  "second-wind": { domain: "verdant", type: "Restoration", sigil: "❧", number: "012" },
};

const FALLBACK_META = { domain: "void", type: "Arcana", sigil: "✦", number: "000" };

/** One seat: nameplate, fanned hand and piles, on its own half of the table. */
export function playerPanel(view, seat, page) {
  const player = view.players[seat];
  const over = view.phase === "over";
  const active = view.activeSeat === seat && !over;

  const zone = element("section", `zone zone-${seat.toLowerCase()}${active ? " zone-active" : ""}`);
  zone.dataset.seat = seat;

  const plate = element("div", "nameplate");
  const sigil = element("span", "nameplate-sigil", seat);
  sigil.setAttribute("aria-hidden", "true");

  const identity = element("div", "nameplate-text");
  identity.append(
    element("h2", "nameplate-name", player.name),
    element("p", "nameplate-role", active ? "To move" : over ? "Match over" : "Waiting"),
  );

  const stats = element("dl", "nameplate-stats");
  for (const [label, value, kind] of [
    ["Stability", player.stability, "stability"],
    ["Shield", player.shield, "shield"],
    ["Energy", player.energy, "energy"],
  ]) {
    const group = element("div", `stat stat-${kind}`);
    group.append(element("dt", "", label), element("dd", "", String(value)));
    stats.append(group);
  }

  plate.append(sigil, identity, stats);
  zone.append(plate);

  const hand = element("div", "hand-fan");
  hand.setAttribute("role", "list");
  hand.setAttribute("aria-label", `${player.name}'s hand, ${player.handCount} cards, face up`);
  const count = player.hand.length;

  // Only cards the seat can pay for right now can leave the hand.
  const playable = new Set(
    active
      ? (view.legalActions || [])
          .filter((action) => action.type === "play_card")
          .map((action) => action.handIndex)
      : [],
  );

  player.hand.forEach((card, handIndex) => {
    const slot = element("div", "hand-slot");
    const offset = handIndex - (count - 1) / 2;
    slot.style.setProperty("--tilt", `${(offset * 2.4).toFixed(2)}deg`);
    slot.style.setProperty("--lift", `${Math.round(Math.abs(offset) * 3)}px`);
    slot.style.setProperty("--z", String(10 + handIndex));
    slot.setAttribute("role", "listitem");

    const draggable = playable.has(handIndex);
    slot.append(
      cardFrame(card, {
        draggable,
        dimmed: active && !draggable,
        dragPayload: { seat, handIndex, revision: view.revision },
      }),
    );
    if (!draggable) slot.classList.add("hand-slot-idle");
    hand.append(slot);
  });

  if (count === 0) hand.append(element("p", "hand-empty", "No cards in hand."));
  zone.append(hand);

  const piles = element("div", "piles");
  piles.append(
    pile("Deck", player.deckCount, "deck"),
    pile("Discard", player.discardCount, "discard"),
  );
  zone.append(piles);

  return zone;
}

/** A card-back stack with its count, the way a deck and discard pile sit on a table. */
function pile(label, count, kind) {
  const node = element("div", `pile pile-${kind}`);
  const back = element("div", "pile-back");
  back.setAttribute("aria-hidden", "true");
  back.append(element("span", "pile-mark", "✦"));
  node.append(back, element("span", "pile-count", String(count)), element("span", "pile-label", label));
  node.setAttribute("aria-label", `${label}: ${count} cards`);
  return node;
}

/**
 * One card, drawn as a framed trading card with no art. A playable card is draggable;
 * `dragPayload` travels to the drop zone on the middle plate.
 */
export function cardFrame(card, { draggable = false, dimmed = false, dragPayload = null } = {}) {
  const meta = CARD_META[card.cardId] || FALLBACK_META;
  const article = element("article", `tcg-card domain-${meta.domain}`);
  article.dataset.card = card.cardId;
  if (dimmed) article.classList.add("tcg-dimmed");

  const frame = element("div", "tcg-frame");

  const head = element("div", "tcg-head");
  const cost = element("span", "tcg-cost", String(card.cost));
  cost.title = `Costs ${card.cost} energy`;
  cost.setAttribute("aria-label", `Costs ${card.cost} energy`);
  const domain = element("span", "tcg-domain", meta.sigil);
  domain.setAttribute("aria-hidden", "true");
  head.append(cost, domain);

  const name = element("h3", "tcg-name", card.name);
  const text = element("p", "tcg-text", card.text);
  const foot = element("p", "tcg-foot");
  foot.append(
    element("span", "", `CB · ${meta.number}`),
    element("span", "tcg-foot-mark", meta.sigil),
  );

  frame.append(head, name, text, foot);
  article.append(frame);

  if (draggable && dragPayload) {
    article.draggable = true;
    article.classList.add("tcg-draggable");
    article.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-card-battle", JSON.stringify(dragPayload));
      event.dataTransfer.setData("text/plain", card.name);
      article.classList.add("tcg-dragging");
    });
    article.addEventListener("dragend", () => article.classList.remove("tcg-dragging"));
  }

  article.append(
    element("p", "tcg-sr", `${card.name}. Cost ${card.cost}. ${meta.type}. ${card.text}`),
  );
  return article;
}

/**
 * The battlefield plate in the middle: the card that just resolved, filling the width
 * of the Rift, with the table's status line beside it. It is also the drop zone: a card
 * dragged up from the active seat's hand is played when it lands here.
 */
export function centerColumn(view, page = null) {
  const rift = element("section", "rift");
  rift.dataset.active = view.activeSeat;

  const plate = element("div", "plate plate-last");
  plate.append(element("p", "plate-kicker", "Last card played"));
  bindDropZone(plate, page, view);

  const body = element("div", "plate-body");
  const entry = view.lastMove;

  if (entry && entry.cardId && CARD_META[entry.cardId]) {
    const card = element("div", "last-card");
    card.append(
      cardFrame({
        cardId: entry.cardId,
        name: entry.card,
        cost: entry.cost ?? "—",
        text: entry.text || "",
      }),
    );
    body.append(card);
  } else {
    const back = element("div", "rift-mark");
    back.setAttribute("aria-hidden", "true");
    back.append(element("span", "rift-mark-glyph", "✦"));
    body.append(back, element("p", "plate-caption", "No card has resolved yet"));
  }

  const side = element("div", "plate-side");
  const status = element("p", "plate-status", "");
  status.id = "match-status";
  side.append(status);
  if (view.phase !== "over") {
    side.append(element("p", "plate-hint", "Drag a card here to play it."));
  }

  plate.append(body, side);
  rift.append(plate);
  return rift;
}

/** Turn a dragged card into a play when it is dropped on the plate. */
function bindDropZone(plate, page, view) {
  if (!page || view.phase === "over") return;
  const clear = () => plate.classList.remove("plate-drop");

  plate.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    plate.classList.add("plate-drop");
  });
  plate.addEventListener("dragleave", (event) => {
    if (!plate.contains(event.relatedTarget)) clear();
  });
  plate.addEventListener("drop", (event) => {
    event.preventDefault();
    clear();
    const raw = event.dataTransfer?.getData("application/x-card-battle");
    if (!raw) return;
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    const result = page.dropCard(payload);
    page.announce(result, result.ok ? `${result.played} played.` : "That card could not be played.");
  });
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
