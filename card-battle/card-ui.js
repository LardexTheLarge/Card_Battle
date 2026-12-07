/**
 * Card Battle - the board's card and seat rendering.
 *
 * The table borrows the language of a real trading-card simulator: a battlefield
 * plate in the middle, each seat's hand fanned across its own half of the table,
 * and piles stacked at the corner of the plate.
 *
 * Every card is drawn as a framed trading card: art window, cost gem, domain mark, type
 * band, name plate, rules box and a footer. The DOM is built here so app.js stays about
 * the match, not about markup.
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

  player.hand.forEach((card, handIndex) => {
    const slot = element("div", "hand-slot");
    const offset = handIndex - (count - 1) / 2;
    slot.style.setProperty("--tilt", `${(offset * 2.4).toFixed(2)}deg`);
    slot.style.setProperty("--lift", `${Math.round(Math.abs(offset) * 3)}px`);
    slot.style.setProperty("--z", String(10 + handIndex));
    slot.setAttribute("role", "listitem");

    slot.append(
      cardFrame(card, {
        playable: active,
        onPlay: () => {
          const result = page.playCard({ handIndex, expectedRevision: page.match.revision });
          page.announce(result, `${card.name} played.`);
        },
      }),
    );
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

/** One card, drawn as a framed trading card. */
export function cardFrame(card, { playable = false, onPlay = null } = {}) {
  const meta = CARD_META[card.cardId] || FALLBACK_META;
  const article = element("article", `tcg-card domain-${meta.domain}`);
  article.dataset.card = card.cardId;
  article.style.setProperty("--card-art", `url("art/${card.cardId}.jpg")`);

  const frame = element("div", "tcg-frame");

  const art = element("div", "tcg-art");
  const cost = element("span", "tcg-cost", String(card.cost));
  cost.setAttribute("aria-hidden", "true");
  const domain = element("span", "tcg-domain", meta.sigil);
  domain.setAttribute("aria-hidden", "true");
  art.append(cost, domain);

  const band = element("p", "tcg-band", meta.type);
  const name = element("h3", "tcg-name", card.name);
  const text = element("p", "tcg-text", card.text);
  const foot = element("p", "tcg-foot");
  foot.append(
    element("span", "", `CB · ${meta.number}`),
    element("span", "tcg-foot-mark", meta.sigil),
  );

  frame.append(art, band, name, text, foot);
  article.append(frame);

  if (playable && onPlay) {
    const button = element("button", "tcg-play", "Play");
    button.type = "button";
    button.setAttribute("aria-label", `Play ${card.name}, cost ${card.cost}`);
    button.addEventListener("click", onPlay);
    article.append(button);
  }

  article.append(
    element("p", "tcg-sr", `${card.name}. Cost ${card.cost}. ${meta.type}. ${card.text}`),
  );
  return article;
}

/**
 * The battlefield plate in the middle: the card that just resolved, filling the width
 * of the Rift, with the table's status line beside it.
 */
export function centerColumn(view) {
  const rift = element("section", "rift");
  rift.dataset.active = view.activeSeat;

  const plate = element("div", "plate plate-last");
  plate.append(element("p", "plate-kicker", "Last card played"));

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

  plate.append(body, side);
  rift.append(plate);
  return rift;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
