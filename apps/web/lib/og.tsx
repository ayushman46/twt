import { ImageResponse } from "next/og";
import { BRAND } from "@twtdash/shared";
import { DEMO_POSTS } from "@/components/landing/demo/posts";
import { indexPosts, markWords, search } from "@/components/landing/demo/search";
import { categoryNames } from "./i18n/categories";
import { OG_IMAGE_ALT } from "./site";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_ALT = OG_IMAGE_ALT;

/* The site's light theme (app/globals.css), as solid colours. */
const C = {
  ground: "#EBEAE7",
  sheet: "#FFFFFF",
  tile: "#F4F3F1",
  line: "#DADAD6",
  fg: "#141414",
  fg2: "#3B3B39",
  muted: "#5D5C59",
  mark: "#FCE88A",
} as const;

/** packages/shared/assets/logo.svg: flat blue squircle, white bookmark with a dash cut out. */
const LOGO_GLYPH =
  '<path transform="translate(-2 0)" d="M44 24h44a7 7 0 0 1 7 7v71.2a3.2 3.2 0 0 1-5 2.6L66 88 42 104.8a3.2 3.2 0 0 1-5-2.6V31a7 7 0 0 1 7-7z" fill="#fff"/><rect x="52" y="49" width="24" height="9" rx="4.5" fill="#3D5BD9"/>';

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#3D5BD9"/>${LOGO_GLYPH}</svg>`;

/** Full-bleed variant for the Apple touch icon (iOS applies its own corner mask). */
const LOGO_FULL_BLEED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#3D5BD9"/>${LOGO_GLYPH}</svg>`;

const toDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

export const LOGO_DATA_URI = toDataUri(LOGO_SVG);
export const LOGO_FULL_BLEED_DATA_URI = toDataUri(LOGO_FULL_BLEED_SVG);

/**
 * Fetch a Google Font subset as TTF for Satori. Returns null (falling back to
 * the default font) if the network is unavailable at build time.
 */
async function loadGoogleFont(family: string, text: string, axis = ""): Promise<ArrayBuffer | null> {
  try {
    const url = `https://fonts.googleapis.com/css2?family=${family}${axis}&text=${encodeURIComponent(text)}`;
    const css = await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text();
    const src = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
    if (!src) return null;
    const res = await fetch(src, { signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

const HEADLINE = ["Find the post", "you saved on X."];
const SUBTITLE = "Your X bookmarks, sorted by topic and searchable, in your own browser. Free.";
const QUERY = "2017 attention paper";
const CATEGORIES = categoryNames("en");
/** What the home page's live search finds: this post alone (tests/unit/site.test.mjs). */
const { posts: [RESULT], terms: TERMS } = search(DEMO_POSTS, indexPosts(DEMO_POSTS, CATEGORIES), QUERY);

type FontOptions = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]>;

/** Satori has no inline highlighting: lay the words out one by one, and colour the ones that match. */
function Words({ text, size, color, oneLine = false }: { text: string; size: number; color: string; oneLine?: boolean }) {
  return (
    <div style={{ display: "flex", flexWrap: oneLine ? "nowrap" : "wrap", flexShrink: 0, maxWidth: "100%", fontSize: size, lineHeight: 1.45, color }}>
      {text.split(/\s+/).map((word, i) => {
        const hit = markWords(word, TERMS).some((run) => run.hit);
        return (
          <span key={i} style={{ marginRight: size * 0.27, borderRadius: 4, backgroundColor: hit ? C.mark : "transparent" }}>
            {word}
          </span>
        );
      })}
    </div>
  );
}

/** 1200×630 share card: the promise, and a search that has just found something. */
export async function renderOgImage(): Promise<ImageResponse> {
  const text = `${BRAND.name}${HEADLINE.join("")}${SUBTITLE}${QUERY}${RESULT.text}${RESULT.title}${RESULT.name}${CATEGORIES[RESULT.category]}`;

  const [geistRegular, geistSemibold] = await Promise.all([
    loadGoogleFont("Geist", text, ":wght@400"),
    loadGoogleFont("Geist", text, ":wght@600"),
  ]);

  const fonts: FontOptions = [];
  if (geistRegular) fonts.push({ name: "Geist", data: geistRegular, weight: 400, style: "normal" });
  if (geistSemibold) fonts.push({ name: "Geist", data: geistSemibold, weight: 600, style: "normal" });

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: "48px 56px 0",
          backgroundColor: C.ground,
          color: C.fg,
          // Without the key, not undefined: Satori splits whatever it is given.
          ...(geistRegular && { fontFamily: "Geist" }),
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 98, fontWeight: 600, letterSpacing: -5, lineHeight: 0.98 }}>
            <span>{HEADLINE[0]}</span>
            <span>{HEADLINE[1]}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", width: 330, paddingBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- Satori renders plain <img> */}
              <img src={LOGO_DATA_URI} width={38} height={38} alt="" />
              <span style={{ fontSize: 30, fontWeight: 600, letterSpacing: -1 }}>{BRAND.name}</span>
            </div>
            <div style={{ display: "flex", marginTop: 14, fontSize: 22, lineHeight: 1.4, color: C.fg2 }}>{SUBTITLE}</div>
          </div>
        </div>

        {/* The live search, running off the bottom edge. */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flexGrow: 1,
            marginTop: 40,
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            border: `1px solid ${C.line}`,
            borderBottomWidth: 0,
            backgroundColor: C.sheet,
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", height: 78, padding: "0 26px", borderBottom: `1px solid ${C.line}` }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <span style={{ marginLeft: 16, fontSize: 30, fontWeight: 600, letterSpacing: -0.6 }}>{QUERY}</span>
          </div>
          <div style={{ display: "flex", padding: 16 }}>
            <div style={{ display: "flex", flexDirection: "column", width: "100%", padding: "24px 28px", borderRadius: 14, backgroundColor: C.tile }}>
              <Words text={RESULT.text} size={30} color={C.fg} />
              <div style={{ display: "flex", marginTop: 14 }}>
                <Words text={RESULT.title ?? ""} size={23} color={C.muted} oneLine />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14, fontSize: 19, color: C.muted }}>
                <span style={{ color: C.fg2 }}>{RESULT.name}</span>
                <span>{CATEGORIES[RESULT.category]}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: fonts.length > 0 ? fonts : undefined },
  );
}
