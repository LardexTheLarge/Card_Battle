/**
 * Card Battle - the setup page.
 *
 * This page owns the AI model settings. It saves them as the runtime's own BYOK
 * profile, checks them against the provider with one small real request, and only
 * then opens the table. A key that the provider rejects, a model it does not have,
 * an empty balance or an unreachable endpoint stops here, with the reason.
 */

import { API_KEY_PROVIDERS, providerForApiKey, providerButtons } from "./runtime/ui.js";
import {
  getSelectedByokProfile,
  guessByokProfileName,
  resolveByokRouter,
  saveTabByokSetup,
  upsertByokProfile,
} from "./runtime/byok.js";

const GAME_PAGE = "game.html";
const PROBE_TIMEOUT_MS = 20_000;
const SEED_WORDS = ["ember", "ash", "rift", "storm", "frost", "gloam", "brine", "thorn"];

const dom = {
  grid: document.querySelector("#provider-grid"),
  form: document.querySelector("#setup-form"),
  router: document.querySelector("#setup-router"),
  model: document.querySelector("#setup-model"),
  key: document.querySelector("#setup-key"),
  keyHelp: document.querySelector("#setup-key-help"),
  start: document.querySelector("#setup-start"),
  save: document.querySelector("#setup-save"),
  status: document.querySelector("#setup-status"),
};

let chosenProvider = null;

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

function renderProviders() {
  for (const provider of providerButtons()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "provider";
    button.dataset.router = provider.router;
    button.dataset.model = provider.model;
    button.setAttribute("aria-pressed", "false");
    button.append(
      element("span", "provider-name", provider.name),
      element("span", "provider-access", `${provider.accessNote} ↗`),
    );
    button.addEventListener("click", () => chooseProvider(provider));
    dom.grid.append(button);
  }
}

/** Fill the form from a provider preset, leaving anything the visitor typed alone. */
function chooseProvider(provider) {
  chosenProvider = provider;
  dom.router.value = provider.router;
  dom.model.value = provider.model;
  for (const button of dom.grid.querySelectorAll(".provider")) {
    button.setAttribute("aria-pressed", String(button.dataset.router === provider.router));
  }
  showKeyLink(provider);
  dom.key.focus();
}

function showKeyLink(provider) {
  const existing = dom.keyHelp.querySelector("a");
  if (existing) existing.remove();
  if (!provider?.keyUrl) return;
  const link = document.createElement("a");
  link.href = provider.keyUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = ` Get a ${provider.name} key ↗`;
  dom.keyHelp.append(link);
}

/* ------------------------------------------------------------------ */
/* Form                                                                */
/* ------------------------------------------------------------------ */

function readForm() {
  return {
    key: dom.key.value.trim(),
    router: resolveByokRouter(dom.router.value.trim()).replace(/\/+$/, ""),
    model: dom.model.value.trim(),
  };
}

/** The first thing wrong with the settings, or null. */
function problemWith(values) {
  if (!values.key) return { field: dom.key, reason: "Paste your provider's API key to continue." };
  if (!values.router) {
    return { field: dom.router, reason: "Choose a provider above, or paste its OpenAI-compatible provider URL." };
  }
  if (!/^https?:\/\//i.test(values.router)) {
    return { field: dom.router, reason: "The provider URL must start with https://." };
  }
  if (!values.model) {
    return { field: dom.model, reason: "Enter the model name your provider gives you, such as gpt-5.5." };
  }
  return null;
}

function setStatus(text, tone = "") {
  dom.status.textContent = text;
  if (tone) dom.status.dataset.tone = tone;
  else delete dom.status.dataset.tone;
}

function setBusy(busy) {
  dom.start.disabled = busy;
  dom.save.disabled = busy;
  dom.form.setAttribute("aria-busy", String(busy));
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

/** Save these settings as the browser's selected profile and this tab's setup. */
function save(values) {
  const current = getSelectedByokProfile();
  const { profile } = upsertByokProfile(
    {
      id: current?.id,
      name: guessByokProfileName(values),
      key: values.key,
      router: values.router,
      model: values.model,
    },
    { select: true },
  );
  if (!profile) throw new Error("Those settings were not saved. Check the values and try again.");
  saveTabByokSetup({ key: profile.key, router: profile.router, model: profile.model });
  return profile;
}

/* ------------------------------------------------------------------ */
/* Checking the provider                                               */
/* ------------------------------------------------------------------ */

/**
 * Send one tiny completion to the provider. Resolves {ok: true} or {ok: false, reason}.
 * Nothing about the match happens until this passes.
 */
async function probe(values) {
  const endpoint = `${values.router}/chat/completions`;
  const first = await attempt(endpoint, values, { max_tokens: 8 });
  if (first.ok || !first.retryableParameter) return first;
  // Newer reasoning models refuse max_tokens; max_completion_tokens is the replacement.
  return attempt(endpoint, values, { max_completion_tokens: 8 });
}

async function attempt(endpoint, values, limit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${values.key}`,
      },
      body: JSON.stringify({
        model: values.model,
        messages: [{ role: "user", content: "Reply with the single word OK." }],
        temperature: 0,
        ...limit,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    return { ok: false, reason: unreachable(error, values) };
  }
  clearTimeout(timer);

  if (response.ok) return { ok: true };

  const raw = await response.text().catch(() => "");
  const detail = errorDetail(raw, values);
  if (response.status === 400 && /max_tokens|max_completion_tokens|unsupported parameter|unrecognized/i.test(detail)) {
    return { ok: false, retryableParameter: true, reason: detail };
  }
  return { ok: false, reason: describeFailure(response.status, detail, values) };
}

function errorDetail(raw, values) {
  let message = "";
  try {
    const data = JSON.parse(raw);
    message = data?.error?.message || data?.error?.type || data?.message || "";
  } catch {
    message = String(raw || "");
  }
  // Never echo the key back, even if a provider quotes it.
  if (values.key) message = String(message).split(values.key).join("[key]");
  return String(message).replace(/\s+/g, " ").trim().slice(0, 240);
}

function unreachable(error, values) {
  if (error?.name === "AbortError") {
    return `The provider did not answer within ${PROBE_TIMEOUT_MS / 1000} seconds. Check the provider URL and try again.`;
  }
  return `The browser could not reach ${hostOf(values.router)}. Check the provider URL and your connection, and that the provider allows requests from a browser.`;
}

function describeFailure(status, detail, values) {
  const tail = detail ? ` ${detail}` : "";
  if (status === 401) {
    return `The provider rejected this key (401). Check that you pasted the whole key.${tail}`;
  }
  if (status === 403) {
    return `The provider refused this key (403). Check its permissions or region.${tail}`;
  }
  if (status === 402) {
    return `This key has no credit left (402). Top up the provider account, or use another key.${tail}`;
  }
  if (status === 404) {
    return `The provider has no model called "${values.model}" at this URL (404). Check the model name and the provider URL.${tail}`;
  }
  if (status === 429) {
    if (/quota|credit|insufficient|billing|exceeded your current quota|free tier/i.test(detail)) {
      return `This key has used its quota (429). Wait for the limit to reset, top up, or use another key.${tail}`;
    }
    return `The provider is rate-limiting this key (429). Wait a moment and try again.${tail}`;
  }
  if (status === 400) {
    return `The provider rejected the request (400).${tail}`;
  }
  if (status >= 500) {
    return `The provider is having trouble (${status}). Try again in a moment.${tail}`;
  }
  return `The provider answered ${status}.${tail || " Check the provider URL and model."}`;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "the provider";
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

function submitSettings() {
  const values = readForm();
  const problem = problemWith(values);
  if (problem) {
    setStatus(problem.reason, "error");
    problem.field.focus();
    return null;
  }
  return values;
}

function handleSave(event) {
  event.preventDefault();
  const values = submitSettings();
  if (!values) return;
  try {
    const profile = save(values);
    setStatus(`Saved "${profile.name}". Start a match when you are ready.`, "ok");
  } catch (error) {
    setStatus(error.message, "error");
  }
}

async function handleStart(event) {
  event.preventDefault();
  const values = submitSettings();
  if (!values) return;
  setBusy(true);
  setStatus(`Checking "${values.model}" with ${hostOf(values.router)}…`);
  const result = await probe(values);
  setBusy(false);
  if (!result.ok) {
    setStatus(`The match did not start. ${result.reason}`, "error");
    return;
  }
  try {
    save(values);
  } catch (error) {
    setStatus(`The match did not start. ${error.message}`, "error");
    return;
  }
  setStatus("Setup verified. Dealing the table…", "ok");
  const seed = makeSeed();
  window.location.assign(`${GAME_PAGE}?seed=${encodeURIComponent(seed)}&play=1`);
}

function makeSeed() {
  const word = SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
  const number = 2 + Math.floor(Math.random() * 97);
  return `${word}-${number}`;
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

renderProviders();

const saved = getSelectedByokProfile();
if (saved) {
  dom.router.value = saved.router || "";
  dom.model.value = saved.model || "";
  dom.key.value = saved.key || "";
  const match = API_KEY_PROVIDERS.find(
    (provider) => provider.router && provider.router.replace(/\/+$/, "") === String(saved.router).replace(/\/+$/, ""),
  );
  if (match) {
    chosenProvider = match;
    showKeyLink(match);
    for (const button of dom.grid.querySelectorAll(".provider")) {
      button.setAttribute("aria-pressed", String(button.dataset.router === match.router));
    }
  }
  setStatus(`Saved setup "${saved.name}" is ready. Start a match when you are ready.`);
}

dom.key.addEventListener("input", () => {
  if (chosenProvider) return;
  const match = providerForApiKey(dom.key.value);
  if (match) chooseProvider(match);
});

dom.form.addEventListener("submit", handleStart);
dom.save.addEventListener("click", handleSave);
