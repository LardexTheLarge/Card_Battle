// Serve the Card Battle folder locally, with no dependencies.
//
// Usage:
//   node scripts/serve.mjs [--host 127.0.0.1] [--port 3000]
//
// Open the printed URL, then add your AI provider key in the page's "AI model settings".
//
// It sends the headers a host must send for an agentified static site:
//   * Access-Control-Allow-Origin: * on the public files only (agent-manifest.json,
//     each network file the manifest names, links.json, agent-mcp.json and the two
//     .well-known files), so other agent sites can read them;
//   * the sandbox worker's Content-Security-Policy on runtime/sandbox-worker.js;
//   * Cache-Control: no-store, and no framing headers, so bridge pages can be framed.
// A real deployment has to send the same headers.
//
// Stop it with Ctrl+C.

import { readFile, realpath, stat } from "node:fs/promises";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The site folder: the parent of this script's folder. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The policy for the coded-tool worker. */
const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";

/** Content types by file extension; anything else is sent as bytes. */
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

const USAGE = [
  "Usage: node scripts/serve.mjs [--host 127.0.0.1] [--port 3000]",
  "  --host  Address to listen on. Default 127.0.0.1; use 0.0.0.0 to let other machines reach it.",
  "  --port  Port to listen on. Default 3000; use 0 for any free port.",
].join("\n");

/** Parse the command line into {host, port, help}. */
function parseArgs(argv) {
  const options = { host: "127.0.0.1", port: 3000, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--host" || arg === "--port") {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error(`${arg} needs a value.`);
      }
      if (arg === "--host") {
        options.host = value;
      } else {
        options.port = Number(value);
      }
      index += 1;
    } else if (arg.startsWith("--host=") || arg.startsWith("--port=")) {
      const [name, value] = arg.slice(2).split("=");
      options[name] = name === "port" ? Number(value) : value;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!options.help && (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)) {
    throw new Error("--port needs a number from 0 to 65535.");
  }
  return options;
}

/** Say whether a path is the site folder or inside it. */
function inside(root, target) {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

/**
 * The URL paths that get CORS, read from the manifest on each request so a rebuilt
 * network file needs no restart.
 */
async function publicPaths(root) {
  const paths = new Set(["/agent-manifest.json", "/links.json", "/agent-mcp.json"]);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path.join(root, "agent-manifest.json"), "utf8"));
  } catch (error) {
    return paths;
  }
  for (const entry of Array.isArray(manifest.networks) ? manifest.networks : []) {
    const file = entry && typeof entry.hocon === "string" ? entry.hocon : "";
    // A network file on another host is not served from here.
    if (file && !/^[a-z][a-z0-9+.-]*:/i.test(file)) {
      paths.add(`/${file.replace(/^[./]+/, "")}`);
    }
  }
  const protocol = String((manifest.linking || {}).protocol || "");
  const match = protocol.match(/^([a-z][a-z0-9-]*)-link\/v1$/);
  if (match) {
    paths.add(`/.well-known/${match[1]}.json`);
    paths.add(`/.well-known/${match[1]}-agent.json`);
  }
  return paths;
}

/** Send one response with the headers every response gets. */
function send(request, response, status, headers, body) {
  headers["Cache-Control"] = "no-store";
  headers["Content-Length"] = Buffer.byteLength(body);
  response.writeHead(status, headers);
  response.end(request.method === "HEAD" ? "" : body);
}

/** Answer one request from the site folder, or with an error status. */
async function answer(root, request, response) {
  let urlPath = "/";
  try {
    urlPath = new URL(request.url, "http://127.0.0.1").pathname;
  } catch (error) {
    send(request, response, 400, {}, "Bad request");
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    send(request, response, 405, { Allow: "GET, HEAD" }, "Method not allowed");
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch (error) {
    send(request, response, 400, {}, "Bad request");
    return;
  }
  if (decoded.includes("\0")) {
    send(request, response, 403, {}, "Forbidden");
    return;
  }
  const target = path.resolve(root, `.${path.sep}${decoded}`);
  let file = target;
  try {
    file = await realpath(target);
  } catch (error) {
    // A missing file is answered with 404 below.
  }
  if (!inside(root, file)) {
    send(request, response, 403, {}, "Forbidden");
    return;
  }
  let info;
  try {
    info = await stat(file);
  } catch (error) {
    send(request, response, 404, {}, "Not found");
    return;
  }
  if (info.isDirectory()) {
    if (!urlPath.endsWith("/")) {
      send(request, response, 301, { Location: `${urlPath}/` }, "");
      return;
    }
    file = path.join(file, "index.html");
  }
  let body;
  try {
    body = await readFile(file);
  } catch (error) {
    send(request, response, 404, {}, "Not found");
    return;
  }
  const headers = { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" };
  if ((await publicPaths(root)).has(urlPath)) {
    headers["Access-Control-Allow-Origin"] = "*";
  }
  if (urlPath === "/runtime/sandbox-worker.js") {
    headers["Content-Security-Policy"] = WORKER_CSP;
  }
  send(request, response, 200, headers, body);
}

/** Start the server and print its URL. */
async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const root = await realpath(ROOT);
  if (!["127.0.0.1", "localhost", "::1"].includes(options.host)) {
    console.warn(`WARNING: ${options.host} is not a loopback address, so other machines may reach this server.`);
  }
  const server = http.createServer((request, response) => {
    answer(root, request, response).catch((error) => {
      if (!response.headersSent) {
        send(request, response, 500, {}, "Server error");
      }
      console.error(error);
    });
  });
  server.listen(options.port, options.host);
  try {
    await once(server, "listening");
  } catch (error) {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${options.port} is in use. Stop the other server or pass another --port.`);
    } else {
      console.error(`Cannot serve ${root}: ${error.message}`);
    }
    return 2;
  }
  const { port } = server.address();
  const shown = options.host.includes(":") ? `[${options.host}]` : options.host;
  console.log(`Card Battle is at http://${shown}:${port}/`);
  console.log("Add your AI provider key in the page's \"AI model settings\" to run a match. Ctrl+C stops the server.");
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
