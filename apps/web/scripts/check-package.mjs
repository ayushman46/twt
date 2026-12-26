/**
 * Is a built extension zip fit to publish? Used by publish-downloads.mjs before
 * it copies anything; tested in tests/unit/release.test.mjs.
 */
import { inflateRawSync } from "node:zlib";

/** The files in a zip, by name, unpacked. Enough of the format for the zips WXT writes (stored or deflated). */
export function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0) throw new Error("not a zip file");
  const files = new Map();
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left--) {
    const method = bytes.readUInt16LE(at + 10);
    const size = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    const local = bytes.readUInt32LE(at + 42);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + size);
    if (!name.endsWith("/")) files.set(name, method === 0 ? data : inflateRawSync(data));
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}

/** What is wrong with the zip, as plain sentences. An empty list means it can be published. */
export function packageProblems(bytes, { version, licenses }) {
  let files;
  try {
    files = unzip(bytes);
  } catch (err) {
    return [`it can't be read as a zip (${err.message})`];
  }
  const problems = [];
  const text = (name) => files.get(name)?.toString("utf8").replace(/\r\n/g, "\n");
  const manifest = text("manifest.json");
  if (!manifest) problems.push("it has no manifest.json");
  else if (JSON.parse(manifest).version !== version) problems.push(`its manifest says version ${JSON.parse(manifest).version}, not ${version}`);
  for (const name of files.keys()) {
    // A leftover WXT_API_BASE in apps/extension/.env ends up here, and would send license keys to whatever runs on that port.
    if ((name.endsWith(".js") || name === "manifest.json") && /https?:\/\/(localhost|127\.0\.0\.1)\b/.test(text(name))) problems.push(`${name} talks to a server on localhost`);
    if (/\.(pem|key|p12|pfx|crx|har)$|(^|\/)\.env/.test(name)) problems.push(`${name} must not be published`);
  }
  if (text("THIRD_PARTY_LICENSES.txt")?.trim() !== licenses.trim()) {
    problems.push("its THIRD_PARTY_LICENSES.txt is missing or out of date (run `node apps/extension/scripts/third-party-licenses.mjs` and build again)");
  }
  return problems;
}
