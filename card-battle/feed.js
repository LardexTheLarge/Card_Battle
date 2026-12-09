/**
 * Card Battle - the table's chat feed.
 *
 * The table and both seats speak in one chat. The arena master's own answers come from
 * the runtime; the lines the game master writes (whose turn it is, what was refused,
 * how the match ended) are posted into the same thread here, colour-coded by speaker.
 */

export const FEED_NAMES = { gm: "Game master", a: "Player A", b: "Player B" };

/** Lines written before the chat exists are held here and posted once it does. */
const pending = [];
let lastKey = null;

/** Post one line to the chat. A repeat of the line on top of the thread is dropped. */
export function postFeed(seat, text) {
  const clean = String(text ?? "").trim();
  if (!clean) return;
  const key = `${seat}|${clean}`;
  if (key === lastKey) return;
  lastKey = key;

  const thread = typeof document === "undefined" ? null : document.querySelector("#ns-msgs");
  if (!thread) {
    pending.push({ seat, text: clean });
    return;
  }
  thread.append(feedLine(seat, clean));
  thread.scrollTop = thread.scrollHeight;
}

/** Post the lines that were written before the chat was mounted. */
export function flushFeed() {
  if (typeof document === "undefined") return;
  const thread = document.querySelector("#ns-msgs");
  if (!thread) return;
  while (pending.length) {
    const { seat, text } = pending.shift();
    thread.append(feedLine(seat, text));
  }
  thread.scrollTop = thread.scrollHeight;
}

function feedLine(seat, text) {
  const line = document.createElement("div");
  line.className = `ns-msg bot feed feed-${seat}`;
  const who = document.createElement("span");
  who.className = "feed-who";
  who.textContent = FEED_NAMES[seat] || seat;
  const body = document.createElement("span");
  body.className = "feed-text";
  body.textContent = text;
  line.append(who, body);
  return line;
}
