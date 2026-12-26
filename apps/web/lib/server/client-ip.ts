import { createHmac } from "node:crypto";
import { serverKey } from "./secret";

/**
 * Who is calling, as an opaque token for throttling. The address itself is
 * never stored or logged, only a truncated keyed hash of it. The key matters:
 * all IPv4 addresses can be tried against a plain hash within hours.
 *
 * On Vercel these headers are set by the platform and cannot be spoofed by the
 * client. Behind another proxy, make sure it overwrites `x-forwarded-for`.
 *
 * One IPv6 customer owns a whole /64, so the address is cut to that prefix.
 * One IPv4 address can be thousands of people (carrier-grade NAT is the norm
 * on Indian mobile networks): keep every limit built on this generous.
 */
export function clientToken(request: Request): string {
  const h = request.headers;
  const raw = (h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for") ?? "").split(",")[0]!.trim();
  return createHmac("sha256", serverKey("client token")).update(`ip:${networkOf(raw)}`).digest("hex").slice(0, 24);
}

/** IPv4 as is (also when mapped into IPv6); IPv6 as its first four groups. */
export function networkOf(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}
