/* Delivers the site's own pages, scripts and data. A file is compressed once, and a browser that still
 * has the present version gets a short 304 instead of the file. */

import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const pages = new Set(["index.html", "admin.html", "admin-writebacks.html", "deploy-check.html", "VERSION.txt", "manifest.webmanifest", "service-worker.js"]);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png"
};
const compress = {
  br: body => promisify(brotliCompress)(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
  gzip: promisify(gzip)
};
const sha256 = value => createHash("sha256").update(value).digest("base64");

// Scripts may come from this server only, plus the ones written in the page itself, which are named by
// their hash. Another site cannot put the page in a frame. The home page embeds the iLog workspace itself.
function pagePolicy(html) {
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    // Browsers hash the script after turning every line ending into \n.
    .map(([, script]) => `'sha256-${sha256(script.replace(/\r\n?/g, "\n"))}'`);
  return ["script-src " + ["'self'", ...new Set(inline)].join(" "), "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'"].join("; ");
}

function within(folder, file) {
  const path = relative(folder, file);
  return path !== "" && !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

const known = new Map();
async function load(filename) {
  const { mtimeMs, size } = await stat(filename);
  const stamp = mtimeMs + "/" + size;
  const kept = known.get(filename);
  if (kept?.stamp === stamp) return kept;
  const body = await readFile(filename);
  const file = { stamp, body, etag: `W/"${sha256(body)}"`, encoded: {} };
  if (extname(filename) === ".html") file.policy = pagePolicy(body.toString());
  known.set(filename, file);
  return file;
}

function acceptedEncoding(request) {
  const accepted = new Map(String(request.headers["accept-encoding"] ?? "").split(",").map(item => {
    const [name, weight = "1"] = item.trim().toLowerCase().split(/\s*;\s*q=/);
    return [name, Number(weight)];
  }));
  return Object.keys(compress).find(name => accepted.get(name) > 0);
}

// Answers the request, or returns false when the site has no such public file.
export async function serveFile(request, response, path, rootDir) {
  const name = path === "/" ? "index.html" : path.slice(1);
  const parts = name.split("/");
  const inFolder = parts[0] === "assets" || parts[0] === "data";
  const type = types[extname(name)];
  if (!type || !parts.every(part => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part)) || !(pages.has(name) || (inFolder && parts.length > 1))) return false;
  let file;
  try {
    const root = await realpath(rootDir);
    const filename = await realpath(join(root, ...parts));
    if (!within(inFolder ? join(root, parts[0]) : root, filename) || !(inFolder || filename === join(root, basename(name)))) return false;
    file = await load(filename);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) return false;
    throw error;
  }
  // "no-cache" lets the browser keep the file, but ask every time whether it is still the present one.
  const headers = { "content-type": type, "cache-control": "no-cache", etag: file.etag, vary: "accept-encoding" };
  if (file.policy) headers["content-security-policy"] = file.policy;
  if (String(request.headers["if-none-match"] ?? "").split(/\s*,\s*/).includes(file.etag)) {
    response.writeHead(304, headers).end();
    return true;
  }
  const encoding = type === types[".png"] ? undefined : acceptedEncoding(request);
  const body = encoding ? await (file.encoded[encoding] ??= compress[encoding](file.body)) : file.body;
  if (encoding) headers["content-encoding"] = encoding;
  response.writeHead(200, { ...headers, "content-length": body.length });
  response.end(request.method === "HEAD" ? undefined : body);
  return true;
}
