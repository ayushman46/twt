import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Download, Languages, LifeBuoy, Mail, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { AutoDownload } from "@/components/install/auto-download";
import { ChecksumDetails } from "@/components/install/checksum-details";
import { CopyCode, type CopyLabels } from "@/components/install/copy-button";
import {
  AddressBarFigure,
  ExtensionsPageFigure,
  KeepInFrontFigure,
  PickerFigure,
  PinFigure,
  UnzipFigure,
  WelcomeFigure,
} from "@/components/install/illustrations";
import { PhoneFold } from "@/components/install/phone-fold";
import { GuideSection, Kbd, Note, Step, Steps } from "@/components/install/steps";
import { PermissionsList } from "@/components/legal/permissions";
import { SendLink } from "@/components/landing/send-link";
import { BrowserNotice } from "@/components/site/browser-notice";
import { SyncStatus } from "@/components/site/sync-status";
import { ButtonLink, buttonClasses } from "@/components/ui/button-link";
import { en } from "@/lib/i18n/en";
import { hi } from "@/lib/i18n/hi";
import { DownloadLabel } from "@/lib/install-cta";
import { mailHref } from "@/lib/send";
import { BRAND } from "@twtdash/shared";
import { formatReleaseDate, RELEASE, releaseNotes } from "@/lib/release";
import { CHROME_STORE_URL, CONTACT, DOWNLOADS, FIREFOX_ADDON_URL, ISSUES_ARE_PUBLIC, SITE_URL, SUPPORT_EMAIL, SUPPORT_LABEL, SUPPORT_URL } from "@/lib/site";

/*
 * The install guide, in English (/install) and हिन्दी (/hi/install). One
 * component so both languages always describe the same steps; the copy for
 * each language is below. Labels of Chrome's own UI ("Developer mode",
 * "Load unpacked") stay as Chrome shows them; twtdash's own labels match the
 * extension in that language ("Sync bookmarks" / "बुकमार्क सिंक करें").
 */

type Locale = "en" | "hi";
type Browser = "chrome" | "firefox";
type StepCopy = { title: string; body: ReactNode; figure?: ReactNode; trouble?: { title: string; items: ReactNode[] } };

const code = "font-mono text-[0.9em] text-fg-2";

/** Chrome's extensions page, at the address it has in the visitor's browser. */
const ExtensionsAddress = () => (
  <>
    <code className={`${code} off-edge`}>chrome://extensions</code>
    <code className={`${code} on-edge`}>edge://extensions</code>
  </>
);

/** The same checksums in the public repository: a copy that doesn't come from this site. */
const CHECKSUMS_ON_GITHUB = `${BRAND.repoUrl}/blob/main/apps/web/public/downloads/version.json`;

const ExtensionsAddressFigure = () => (
  <>
    <div className="off-edge">
      <AddressBarFigure url="chrome://extensions" />
    </div>
    <div className="on-edge">
      <AddressBarFigure url="edge://extensions" />
    </div>
  </>
);

interface Copy {
  h1: string;
  lead: string;
  download: { chrome: string; edge: string; firefox: string };
  /** Said once the download that started by itself is under way (components/install/auto-download.tsx). */
  auto: { started: string; missed: string; again: string };
  /** Opens the steps on a phone, where they are folded. */
  fold: (n: number) => string;
  store: { chrome: string; firefox: string; note: string };
  /** To the live search on the home page: twtdash before installing it. */
  tryFirst: { href: string; label: string };
  seeAccess: string;
  otherLanguage: { href: string; lang: string; label: string };
  release: (version: string, date: string) => string;
  sha: { summary: string; label: string; check: ReactNode };
  /** Said before the steps while there is no signed add-on. "Firefox" leads to its steps. */
  firefoxLimit: ReactNode;
  copyLabels: CopyLabels;
  chrome: { title: string; lead: string; steps: StepCopy[]; devModeSafe: string; updateNote: ReactNode };
  firefox: { title: string; lead: ReactNode; steps: StepCopy[]; note: ReactNode };
  firstSync: { title: string; lead: string; rules: string; beta: ReactNode; steps: StepCopy[] };
  update: { title: string; lead: string; latest: (version: string, date: string) => string; steps: StepCopy[]; empty: ReactNode; firefox: ReactNode; backup: ReactNode };
  permissions: { title: string; lead: string };
  /** Answers that are not needed to install twtdash, so the home page leaves them to this one. */
  more: { title: string; items: Array<{ id: string; q: string; a: ReactNode }> };
  help: { title: string; body: ReactNode; cta: { href: string; label: string } };
}

const EN: Copy = {
  h1: "Install twtdash",
  lead: "You install it by hand, from a zip. The steps show what to press. No twtdash account and no API key.",
  download: { chrome: "Download for Chrome", edge: "Download for Edge", firefox: "Download for Firefox" },
  auto: { started: "Your download has started.", missed: "Didn’t start?", again: "Download again." },
  fold: (n) => `Show the ${n} steps`,
  store: { chrome: "Add from Chrome Web Store", firefox: "Add from Firefox Add-ons", note: "Prefer to install by hand? Manual steps are below." },
  tryFirst: { href: "/#try", label: "Try the search on this site first" },
  seeAccess: "See what twtdash can access",
  otherLanguage: { href: "/hi/install", lang: "hi", label: "यह गाइड हिन्दी में पढ़ें" },
  release: (version, date) => `Version ${version} · released ${date}`,
  firefoxLimit: (
    <>
      <a href="#firefox" className="link-inline">
        Firefox
      </a>{" "}
      removes twtdash each time it restarts, so use it there only to try it.
    </>
  ),
  sha: {
    summary: "Check the download (optional)",
    label: "SHA-256",
    check: (
      <>
        To make sure you have the file we published, run <code className={code}>Get-FileHash</code> on the zip in PowerShell (Windows) or{" "}
        <code className={code}>shasum -a 256</code> in Terminal (Mac). The result should match this number, and the{" "}
        <a href={CHECKSUMS_ON_GITHUB} className="link-inline">
          copy on GitHub
        </a>
        . A match means the download wasn’t damaged or swapped on its way to you. It can’t prove that this site itself wasn’t
        tampered with.
      </>
    ),
  },
  copyLabels: { lang: "en", copy: "Copy", copied: "Copied", announce: "Copied to clipboard" },
  chrome: {
    title: "Chrome, Edge, Brave, Arc and Opera",
    lead: "Download it, unzip it, and show your browser the folder.",
    devModeSafe: "Developer mode only lets your browser load an extension from a folder; it changes nothing else on your computer. Only load extensions you trust. Download twtdash from this site only, not from a file or link someone sent you, and check it against the SHA-256 checksum in step 1.",
    steps: [
      { title: "Download the zip", body: null },
      {
        title: "Unzip it into a folder you will keep",
        body: (
          <>
            <p className="off-mac">
              <Kbd>Windows:</Kbd> open Downloads, right-click <code className={code}>twtdash-chrome</code> and choose{" "}
              <Kbd>Extract All</Kbd>. In the box, change the end of the path from{" "}
              <code className={code}>Downloads\twtdash-chrome</code> to <code className={code}>Documents\twtdash</code>, then
              press <Kbd>Extract</Kbd>.
            </p>
            <p className="off-windows">
              <Kbd>Mac:</Kbd> open Downloads and double-click the zip. Rename the new folder to{" "}
              <code className={code}>twtdash</code> and move it to Documents.
            </p>
            <p>Your browser runs twtdash from this folder. If you delete, rename or move it, twtdash stops working.</p>
          </>
        ),
        figure: <UnzipFigure />,
      },
      {
        title: "Open the extensions page and turn on Developer mode",
        body: (
          <>
            <p>Copy this address, paste it into the address bar and press Enter:</p>
            <p>
              <span className="off-edge">
                <CopyCode value="chrome://extensions" />
              </span>
              <span className="on-edge">
                <CopyCode value="edge://extensions" />
              </span>
            </p>
            <p>
              Then press the <Kbd>Developer mode</Kbd> switch. It’s{" "}
              <span className="off-edge">in the top-right corner.</span>
              <span className="on-edge">in the left sidebar.</span>
            </p>
            <p className="off-edge text-[14px]">
              In Brave and Opera the address is <code className={code}>brave://extensions</code> or{" "}
              <code className={code}>opera://extensions</code>.
            </p>
          </>
        ),
        figure: (
          <div className="space-y-3">
            <ExtensionsAddressFigure />
            <ExtensionsPageFigure focus="developer-mode" />
          </div>
        ),
      },
      {
        title: "Press “Load unpacked” and choose the folder",
        body: (
          <p>
            Press <Kbd>Load unpacked</Kbd>, open Documents, click the <code className={code}>twtdash</code> folder once, and press{" "}
            <Kbd>Select Folder</Kbd>
            <span className="off-windows"> (on a Mac, <Kbd>Select</Kbd>)</span>.
          </p>
        ),
        figure: (
          <div className="space-y-3">
            <ExtensionsPageFigure focus="load-unpacked" />
            <PickerFigure />
          </div>
        ),
        trouble: {
          title: "Something not right?",
          items: [
            <>
              <Kbd>There is no twtdash folder in Documents</Kbd>: the zip isn’t unzipped yet, or went somewhere else. Go back to step 2.
            </>,
            <>
              <Kbd>“Manifest file is missing or unreadable”</Kbd>: you picked the folder above or below. Choose the one named{" "}
              <code className={code}>twtdash</code> that has <code className={code}>manifest.json</code> directly inside.
            </>,
            <>
              <Kbd>The folder looks empty in the picker</Kbd>: that’s normal, files are hidden. Press <Kbd>Select Folder</Kbd>.
            </>,
          ],
        },
      },
      {
        title: "It worked if twtdash opens in a new tab",
        body: (
          <>
            <p>
              Press <Kbd>Explore sample data</Kbd> to look around. It needs no X account, and the sample posts go away when you
              sync your own.
            </p>
            <p>No new tab? Click the puzzle-piece icon in the toolbar and choose twtdash.</p>
          </>
        ),
        figure: <WelcomeFigure tab="twtdash" title="Your X bookmarks, sorted and searchable" sync="Sync bookmarks" samples="Explore sample data" focus="samples" />,
      },
    ],
    updateNote: (
      <>
        twtdash doesn’t update by itself. It tells you when a new version is out;{" "}
        <a href="#update" className="link-inline">
          here is how to update
        </a>
        . Your library is kept.
      </>
    ),
  },
  firefox: {
    title: "Firefox, for a trial",
    lead: FIREFOX_ADDON_URL ? (
        <>
          The easiest way is the{" "}
          <a href={FIREFOX_ADDON_URL} className="link-inline">
            signed add-on on Firefox Add-ons
          </a>
          . To try a build by hand, load it as a temporary add-on.
        </>
      ) : (
        "Here twtdash can only be loaded as a temporary add-on. Firefox removes it each time it restarts, so you have to load it again. For daily use, choose Chrome or Edge."
      ),
    steps: [
      { title: "Download the Firefox build", body: <p>Unzip it into a folder you’ll keep.</p> },
      {
        title: "Open the debugging page",
        body: (
          <>
            <p>Paste this into the address bar:</p>
            <p>
              <CopyCode value="about:debugging#/runtime/this-firefox" />
            </p>
          </>
        ),
      },
      {
        title: "Click “Load Temporary Add-on…”",
        body: (
          <p>
            Then pick the <code className={code}>manifest.json</code> file inside the folder you unzipped. twtdash appears in
            your toolbar.
          </p>
        ),
      },
    ],
    note: FIREFOX_ADDON_URL
      ? "Firefox removes temporary add-ons when it restarts. The one from Firefox Add-ons stays."
      : "Firefox keeps a temporary add-on only until it restarts. Your browser’s other add-ons are not affected.",
  },
  firstSync: {
    title: "Your first sync",
    lead: "twtdash reads X’s own page data, so there’s no API key or paid X plan involved.",
    rules: "twtdash scrolls your X bookmarks page to read it; X’s rules restrict automation, and those rules apply to your account.",
    beta: (
      <>
        If sync stops early or misses posts, what came in is kept. Run it again, and tell us on{" "}
        <a className="link-inline" href={SUPPORT_URL}>
          GitHub Issues
        </a>
        . The report under <Kbd>Settings → Sync &amp; capture</Kbd> helps us: you can read all of it before you copy it, and it
        is made without posts or names.
      </>
    ),
    steps: [
      {
        title: "Click “Sync bookmarks”",
        body: (
          <p>
            First log in to x.com in this same browser; twtdash never asks for your password. Then press{" "}
            <Kbd>Sync bookmarks</Kbd> in the tab twtdash opened, or behind its icon in the toolbar. It opens your X bookmarks in a
            new tab and scrolls through them for you.
          </p>
        ),
        figure: <WelcomeFigure tab="twtdash" title="Your X bookmarks, sorted and searchable" sync="Sync bookmarks" samples="Explore sample data" focus="sync" />,
      },
      {
        title: "Keep the X tab open and in front until it finishes",
        body: (
          <p>
            Browsers slow down tabs you aren’t looking at, so stay on the X tab while it scrolls (other windows are fine). You can stop any time and keep what came in. The twtdash panel on the page tells you when it’s done.
          </p>
        ),
        figure: (
          <KeepInFrontFigure
            appTab="twtdash"
            xTab="x.com"
            syncing="Syncing your bookmarks…"
            hint="Keep this tab open and in front. You can use other windows."
          />
        ),
      },
      {
        title: "Pin twtdash",
        body: (
          <p>
            Click the puzzle-piece icon in your toolbar and pin <Kbd>twtdash</Kbd> so it’s always one click away.
          </p>
        ),
        figure: <PinFigure />,
      },
      {
        title: "Explore your library",
        body: (
          <p>
            Search, filter by category, tag and star. From now on, posts you bookmark on X in this browser show up in twtdash
            as you save them. For ones you bookmark on your phone, click the twtdash icon and choose <Kbd>Sync</Kbd>: it only fetches
            what’s new. It can import your Likes too.
          </p>
        ),
      },
    ],
  },
  update: {
    title: "Updating twtdash",
    lead: "twtdash doesn’t update by itself. Once a day, while it is open, it checks this site for a new version. From 1.5.0 on, a line on Home tells you once, and a dot stays on Settings until you have looked.",
    latest: (version, date) => `Latest version: ${version}, released ${date}.`,
    steps: [
      { title: "Download the new zip", body: null },
      {
        title: "Unzip it into the same folder",
        body: (
          <>
            <p>
              <Kbd>Windows:</Kbd> right-click the zip and choose <Kbd>Extract All</Kbd>. Click <Kbd>Browse</Kbd>, pick the folder
              you loaded twtdash from before, click <Kbd>Extract</Kbd>, then <Kbd>Replace the files in the destination</Kbd>.
            </p>
            <p>
              <Kbd>Mac:</Kbd> double-click the zip. Open the new folder, copy everything in it into the folder you loaded twtdash
              from before, and choose <Kbd>Replace</Kbd>.
            </p>
            <p>It has to be the same folder: Chrome treats a different one as a new extension, with an empty library.</p>
          </>
        ),
      },
      {
        title: "Reload twtdash",
        body: (
          <p>
            Open <ExtensionsAddress /> and click the reload icon on the twtdash card. Your library
            and settings stay as they were. Home then shows the new version number. When you update from 1.5.0 or later, twtdash
            also compares your library and tells you if it is unchanged.
          </p>
        ),
      },
    ],
    firefox: (
      <>
        In Firefox, load the new build from <code className={code}>about:debugging</code> the same way you installed it.
      </>
    ),
    backup: (
      <>
        Before you start, save a backup: in twtdash, open <Kbd>Settings → Data &amp; export</Kbd> and choose{" "}
        <Kbd>Full backup</Kbd>.
      </>
    ),
    empty: (
      <>
        <Kbd>Library looks empty?</Kbd> You loaded a different folder, and your posts are still with the old one. Don’t remove
        the old twtdash card: put the new files in its folder, then reload that card.
      </>
    ),
  },
  permissions: {
    title: "What twtdash can access",
    lead: "Every permission twtdash asks for, in plain words. The privacy policy has the full details.",
  },
  more: {
    title: "Good to know",
    items: [
      {
        id: "nvidia-key",
        q: "How do I turn on AI with my own NVIDIA key?",
        a: (
          <>
            twtdash works without AI. If you want AI sorting, summaries and Ask, sign in at{" "}
            <a href="https://build.nvidia.com" className="link-inline" rel="noopener">
              build.nvidia.com
            </a>
            , open any model, click <Kbd>Get API Key</Kbd> and copy the key. It starts with <code className={code}>nvapi-</code>. In
            twtdash, open <Kbd>Settings → AI features</Kbd>, choose <Kbd>Free NVIDIA key</Kbd> and paste it. Requests then go
            straight from your browser to NVIDIA.
          </>
        ),
      },
      {
        id: "import",
        q: "How do I bring in posts from another tool?",
        a: (
          <>
            Open <Kbd>Settings → Data &amp; export</Kbd> and start <Kbd>Import from another tool</Kbd>. Choose a .csv, .tsv or .txt
            file with links to posts on X, or paste the links. Save an Excel file as CSV first. Check what twtdash found, correct a
            column if it is wrong, then import. You can undo the import, and posts you already have are only added to: nothing
            is replaced.
          </>
        ),
      },
      {
        id: "languages",
        q: "Which languages does twtdash speak?",
        a: "The extension is complete in English and Hindi. Bengali, Marathi, Telugu, Tamil, Gujarati, Kannada, Malayalam and Punjabi are in beta.",
      },
      {
        id: "x-changes",
        q: "What happens if X changes its website?",
        a: "Syncing may stop working until there is a new version. The extension tells you when there is one, and what you have already synced stays in your browser.",
      },
    ],
  },
  help: {
    title: "Stuck?",
    body: SUPPORT_EMAIL ? (
      <>
        Open an issue on{" "}
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        or email{" "}
        <a className="link-inline" href={CONTACT.href}>
          {CONTACT.label}
        </a>
        , and we’ll help you get set up. {ISSUES_ARE_PUBLIC.en}
      </>
    ) : (
      <>
        Open an issue on{" "}
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        and we’ll help you get set up. {ISSUES_ARE_PUBLIC.en}
      </>
    ),
    cta: { href: "/#features", label: "See what twtdash can do" },
  },
};

const HI_COPY: CopyLabels = { lang: "hi", copy: "कॉपी करें", copied: "कॉपी हो गया", announce: "क्लिपबोर्ड पर कॉपी हो गया" };

const HI: Copy = {
  h1: "twtdash इंस्टॉल करें",
  lead: "इसे ज़िप फ़ाइल से ख़ुद इंस्टॉल करना होता है। हर स्टेप में दिखाया गया है कि क्या दबाना है। न twtdash अकाउंट चाहिए, न API key।",
  download: { chrome: "Chrome के लिए डाउनलोड करें", edge: "Edge के लिए डाउनलोड करें", firefox: "Firefox के लिए डाउनलोड करें" },
  auto: { started: "डाउनलोड शुरू हो गया है।", missed: "नहीं हुआ?", again: "फिर से डाउनलोड करें।" },
  fold: (n) => `${n} स्टेप देखें`,
  store: { chrome: "Chrome Web Store से जोड़ें", firefox: "Firefox Add-ons से जोड़ें", note: "ख़ुद इंस्टॉल करना चाहें तो नीचे स्टेप दिए हैं।" },
  tryFirst: { href: "/hi#try", label: "पहले इसी साइट पर सर्च आज़माएं" },
  seeAccess: "twtdash किन चीज़ों तक पहुंचता है",
  otherLanguage: { href: "/install", lang: "en", label: "Read this guide in English" },
  release: (version, date) => `वर्ज़न ${version} · ${date} को जारी`,
  firefoxLimit: (
    <>
      <a href="#firefox" className="link-inline">
        Firefox
      </a>{" "}
      हर रीस्टार्ट पर twtdash को हटा देता है, इसलिए वहां इसे सिर्फ़ आज़माने के लिए लोड करें।
    </>
  ),
  sha: {
    summary: "डाउनलोड जांचें (ज़रूरी नहीं)",
    label: "SHA-256",
    check: (
      <>
        फ़ाइल वही है जो हमने दी है, यह देखने के लिए Windows के PowerShell में ज़िप पर <code className={code}>Get-FileHash</code> चलाएं, या Mac के
        Terminal में <code className={code}>shasum -a 256</code>। नतीजा इस नंबर से और{" "}
        <a href={CHECKSUMS_ON_GITHUB} className="link-inline">
          GitHub पर रखी कॉपी
        </a>{" "}
        से मेल खाना चाहिए। मेल खाने का मतलब है कि फ़ाइल आप तक पहुंचते हुए न ख़राब हुई, न बदली गई। इससे यह साबित नहीं होता कि ख़ुद इस साइट
        से छेड़छाड़ नहीं हुई।
      </>
    ),
  },
  copyLabels: HI_COPY,
  chrome: {
    title: "Chrome, Edge, Brave, Arc और Opera",
    lead: "ज़िप डाउनलोड करें, खोलें, और ब्राउज़र को वह फ़ोल्डर दिखाएं।",
    devModeSafe: "Developer mode बस ब्राउज़र को किसी फ़ोल्डर से एक्सटेंशन लोड करने देता है; आपके कंप्यूटर में और कुछ नहीं बदलता। सिर्फ़ वही एक्सटेंशन लोड करें जिन पर आपको भरोसा हो। twtdash सिर्फ़ इसी साइट से डाउनलोड करें, किसी के भेजे लिंक या फ़ाइल से नहीं, और स्टेप 1 में दिए SHA-256 चेकसम से उसे जांच लें।",
    steps: [
      { title: "ज़िप डाउनलोड करें", body: null },
      {
        title: "ज़िप को ऐसे फ़ोल्डर में खोलें जिसे आप रखेंगे",
        body: (
          <>
            <p className="off-mac">
              <Kbd>Windows:</Kbd> Downloads खोलें, <code className={code}>twtdash-chrome</code> पर राइट-क्लिक करके{" "}
              <Kbd lang="en">Extract All</Kbd> चुनें। खुलने वाले बॉक्स में पाथ के आख़िर में{" "}
              <code className={code}>Downloads\twtdash-chrome</code> की जगह <code className={code}>Documents\twtdash</code> लिखें, फिर{" "}
              <Kbd lang="en">Extract</Kbd> दबाएं।
            </p>
            <p className="off-windows">
              <Kbd>Mac:</Kbd> Downloads खोलें और ज़िप पर डबल-क्लिक करें। नए फ़ोल्डर का नाम <code className={code}>twtdash</code> रखें और उसे
              Documents में ले जाएं।
            </p>
            <p>ब्राउज़र twtdash को इसी फ़ोल्डर से चलाता है। इसे डिलीट करने, नाम बदलने या कहीं और ले जाने पर twtdash चलना बंद हो जाता है।</p>
          </>
        ),
        figure: <UnzipFigure />,
      },
      {
        title: "एक्सटेंशन पेज खोलें और Developer mode चालू करें",
        body: (
          <>
            <p>यह पता कॉपी करें, एड्रेस बार में पेस्ट करें और Enter दबाएं:</p>
            <p>
              <span className="off-edge">
                <CopyCode value="chrome://extensions" labels={HI_COPY} />
              </span>
              <span className="on-edge">
                <CopyCode value="edge://extensions" labels={HI_COPY} />
              </span>
            </p>
            <p>
              फिर <Kbd lang="en">Developer mode</Kbd> (डेवलपर मोड) का स्विच दबाएं। यह <span className="off-edge">ऊपर दाईं ओर है।</span>
              <span className="on-edge">बाईं ओर के साइडबार में है।</span>
            </p>
            <p className="off-edge text-[14px]">
              Brave और Opera में पता है <code className={code}>brave://extensions</code> या <code className={code}>opera://extensions</code>।
            </p>
          </>
        ),
        figure: (
          <div className="space-y-3">
            <ExtensionsAddressFigure />
            <ExtensionsPageFigure focus="developer-mode" />
          </div>
        ),
      },
      {
        title: "“Load unpacked” दबाएं और फ़ोल्डर चुनें",
        body: (
          <p>
            <Kbd lang="en">Load unpacked</Kbd> दबाएं, Documents खोलें, <code className={code}>twtdash</code> फ़ोल्डर पर एक बार क्लिक करें और{" "}
            <Kbd lang="en">Select Folder</Kbd>
            <span className="off-windows"> (Mac पर <Kbd lang="en">Select</Kbd>)</span> दबाएं।
          </p>
        ),
        figure: (
          <div className="space-y-3">
            <ExtensionsPageFigure focus="load-unpacked" />
            <PickerFigure />
          </div>
        ),
        trouble: {
          title: "कुछ ठीक नहीं लग रहा?",
          items: [
            <>
              <Kbd>Documents में twtdash फ़ोल्डर नहीं है</Kbd>: ज़िप अभी खुली नहीं है, या कहीं और खुली है। स्टेप 2 पर वापस जाएं।
            </>,
            <>
              <Kbd lang="en">“Manifest file is missing or unreadable”</Kbd>: आपने ऊपर या अंदर का कोई और फ़ोल्डर चुना है।{" "}
              <code className={code}>twtdash</code> नाम का वह फ़ोल्डर चुनें जिसमें <code className={code}>manifest.json</code> सीधे दिखे।
            </>,
            <>
              <Kbd>फ़ोल्डर ख़ाली दिख रहा है</Kbd>: यह सामान्य है, फ़ाइलें छिपी रहती हैं। <Kbd lang="en">Select Folder</Kbd> दबाएं।
            </>,
          ],
        },
      },
      {
        title: "नए टैब में twtdash खुल जाए, तो काम हो गया",
        body: (
          <>
            <p>
              पहले <Kbd>सैंपल डेटा देखें</Kbd> दबाकर इसे देख लें। इसके लिए X अकाउंट नहीं चाहिए, और अपनी पोस्ट सिंक करने पर सैंपल पोस्ट हट
              जाती हैं।
            </p>
            <p>नया टैब नहीं खुला? टूलबार में पज़ल वाले आइकन पर क्लिक करें और twtdash चुनें।</p>
          </>
        ),
        figure: <WelcomeFigure tab="twtdash" title="आपके X बुकमार्क, छंटे हुए और खोजने में आसान" sync="बुकमार्क सिंक करें" samples="सैंपल डेटा देखें" focus="samples" />,
      },
    ],
    updateNote: (
      <>
        twtdash अपने-आप अपडेट नहीं होता। नया वर्ज़न आने पर आपको बता देता है;{" "}
        <a href="#update" className="link-inline">
          अपडेट करने का तरीका यह रहा
        </a>
        । आपकी लाइब्रेरी सुरक्षित रहती है।
      </>
    ),
  },
  firefox: {
    title: "Firefox, सिर्फ़ आज़माने के लिए",
    lead: FIREFOX_ADDON_URL ? (
        <>
          सबसे आसान तरीका:{" "}
          <a href={FIREFOX_ADDON_URL} className="link-inline">
            Firefox Add-ons पर साइन किया हुआ ऐड-ऑन
          </a>
          । ख़ुद आज़माना हो तो इसे टेम्पररी ऐड-ऑन की तरह लोड करें।
        </>
      ) : (
        "यहां twtdash सिर्फ़ टेम्पररी ऐड-ऑन की तरह चलता है। Firefox हर रीस्टार्ट पर इसे हटा देता है, इसलिए दोबारा लोड करना पड़ता है। रोज़ के इस्तेमाल के लिए Chrome या Edge चुनें।"
      ),
    steps: [
      { title: "Firefox वाला बिल्ड डाउनलोड करें", body: <p>इसे किसी ऐसे फ़ोल्डर में खोलें जो आप रखेंगे।</p> },
      {
        title: "डीबगिंग पेज खोलें",
        body: (
          <>
            <p>यह एड्रेस बार में पेस्ट करें:</p>
            <p>
              <CopyCode
                value="about:debugging#/runtime/this-firefox"
                labels={HI_COPY}
              />
            </p>
          </>
        ),
      },
      {
        title: "“Load Temporary Add-on…” पर क्लिक करें",
        body: (
          <p>
            फिर खोले गए फ़ोल्डर के अंदर <code className={code}>manifest.json</code> फ़ाइल चुनें। twtdash टूलबार में दिखने
            लगेगा।
          </p>
        ),
      },
    ],
    note: FIREFOX_ADDON_URL
      ? "Firefox रीस्टार्ट होने पर टेम्पररी ऐड-ऑन हट जाते हैं। Firefox Add-ons वाला बना रहता है।"
      : "Firefox टेम्पररी ऐड-ऑन को रीस्टार्ट होने तक ही रखता है। आपके बाकी ऐड-ऑन पर कोई असर नहीं पड़ता।",
  },
  firstSync: {
    title: "आपका पहला सिंक",
    lead: "twtdash X का अपना पेज डेटा पढ़ता है — न API key चाहिए, न पेड X प्लान।",
    rules: "twtdash आपका X बुकमार्क पेज पढ़ने के लिए उसे स्क्रॉल करता है; X के नियम ऑटोमेशन पर रोक-टोक लगाते हैं, और वे नियम आपके अकाउंट पर लागू हैं।",
    beta: (
      <>
        सिंक बीच में रुक जाए या पोस्ट छूट जाएं, तो जो आ चुका है वह रहता है। इसे दोबारा चलाएं और{" "}
        <a className="link-inline" href={SUPPORT_URL}>
          GitHub Issues
        </a>{" "}
        पर बताएं। <Kbd>सेटिंग्स → सिंक और कैप्चर</Kbd> में मिलने वाली रिपोर्ट से हमें मदद मिलती है: कॉपी करने से पहले आप उसे पूरा पढ़ सकते
        हैं, और उसे पोस्ट और नाम छोड़कर बनाया जाता है।
      </>
    ),
    steps: [
      {
        title: "“बुकमार्क सिंक करें” दबाएं",
        body: (
          <p>
            पहले इसी ब्राउज़र में x.com पर लॉग इन करें; twtdash कभी आपका पासवर्ड नहीं मांगता। फिर twtdash के खोले हुए टैब में, या
            टूलबार में उसके आइकन पर क्लिक करके, <Kbd>बुकमार्क सिंक करें</Kbd> दबाएं। twtdash आपके X बुकमार्क एक नए टैब में खोलकर आपके लिए
            स्क्रॉल करता है।
          </p>
        ),
        figure: <WelcomeFigure tab="twtdash" title="आपके X बुकमार्क, छंटे हुए और खोजने में आसान" sync="बुकमार्क सिंक करें" samples="सैंपल डेटा देखें" focus="sync" />,
      },
      {
        title: "सिंक पूरा होने तक X वाला टैब खुला और सामने रखें",
        body: (
          <p>
            जो टैब आप नहीं देख रहे, ब्राउज़र उसे धीमा कर देता है, इसलिए स्क्रॉल होते समय X वाले टैब पर ही रहें (दूसरी विंडो
            इस्तेमाल कर सकते हैं)। कभी भी रोक सकते हैं, जो आ चुका वह रहेगा। पेज पर twtdash का पैनल बता
            देता है कि सिंक पूरा हो गया।
          </p>
        ),
        figure: (
          <KeepInFrontFigure
            appTab="twtdash"
            xTab="x.com"
            syncing="आपके बुकमार्क सिंक हो रहे हैं…"
            hint="यह टैब खुला और सामने रखें।"
          />
        ),
      },
      {
        title: "twtdash को पिन करें",
        body: (
          <p>
            टूलबार में पज़ल वाले आइकन पर क्लिक करें और <Kbd>twtdash</Kbd> को पिन कर दें, ताकि यह हमेशा एक क्लिक दूर रहे।
          </p>
        ),
        figure: <PinFigure />,
      },
      {
        title: "अपनी लाइब्रेरी देखें, हिन्दी में भी",
        body: (
          <p>
            खोजें, कैटेगरी से फ़िल्टर करें, टैग और स्टार करें। twtdash आपके ब्राउज़र की भाषा अपने-आप पकड़ लेता है; चाहें तो
            सेटिंग्स में जाकर हिन्दी चुनें। AI के लिए{" "}
            <a href="#nvidia-key" className="link-inline">
              मुफ़्त NVIDIA key
            </a>{" "}
            लगाएं। इसके बाद इस ब्राउज़र में X पर बुकमार्क की गई हर पोस्ट सेव करते ही twtdash में आ जाती है। फ़ोन पर किए बुकमार्क के लिए
            twtdash आइकन पर क्लिक करके <Kbd>सिंक करें</Kbd> दबाएं।
          </p>
        ),
      },
    ],
  },
  update: {
    title: "twtdash अपडेट करना",
    lead: "twtdash अपने-आप अपडेट नहीं होता। खुला हो, तो दिन में एक बार इस साइट पर नया वर्ज़न देखता है। 1.5.0 से होम पर एक लाइन इसे एक बार बताती है, और सेटिंग्स पर एक बिंदी तब तक रहती है जब तक आप देख न लें।",
    latest: (version, date) => `सबसे नया वर्ज़न: ${version}, ${date} को जारी।`,
    steps: [
      { title: "नई ज़िप डाउनलोड करें", body: null },
      {
        title: "उसी फ़ोल्डर में खोलें",
        body: (
          <>
            <p>
              <Kbd>Windows:</Kbd> ज़िप पर राइट-क्लिक करके <Kbd lang="en">Extract All</Kbd> चुनें। <Kbd lang="en">Browse</Kbd> दबाकर वही
              फ़ोल्डर चुनें जिससे twtdash पहले लोड किया था, <Kbd lang="en">Extract</Kbd> दबाएं, फिर{" "}
              <Kbd lang="en">Replace the files in the destination</Kbd>।
            </p>
            <p>
              <Kbd>Mac:</Kbd> ज़िप पर डबल-क्लिक करें। नए फ़ोल्डर की सारी फ़ाइलें उस फ़ोल्डर में कॉपी करें जिससे twtdash पहले लोड किया था,
              और <Kbd lang="en">Replace</Kbd> चुनें।
            </p>
            <p>फ़ोल्डर वही होना चाहिए: अलग फ़ोल्डर को Chrome नया एक्सटेंशन मानता है, जिसकी लाइब्रेरी ख़ाली होती है।</p>
          </>
        ),
      },
      {
        title: "twtdash रीलोड करें",
        body: (
          <p>
            <ExtensionsAddress /> खोलें और twtdash कार्ड पर रीलोड वाला आइकन दबाएं। आपकी लाइब्रेरी और
            सेटिंग्स जैसी थीं वैसी ही रहती हैं। इसके बाद होम पर नए वर्ज़न का नंबर दिखता है। 1.5.0 या उसके बाद के वर्ज़न से अपडेट करने पर twtdash
            आपकी लाइब्रेरी की तुलना भी करता है, और वह वैसी ही हो तो बता देता है।
          </p>
        ),
      },
    ],
    firefox: (
      <>
        Firefox में नया बिल्ड <code className={code}>about:debugging</code> से उसी तरह लोड करें जैसे पहली बार किया था।
      </>
    ),
    backup: (
      <>
        शुरू करने से पहले बैकअप ले लें: twtdash में <Kbd>सेटिंग्स → डेटा और एक्सपोर्ट</Kbd> खोलें और{" "}
        <Kbd>पूरा बैकअप</Kbd> चुनें।
      </>
    ),
    empty: (
      <>
        <Kbd>लाइब्रेरी ख़ाली दिख रही है?</Kbd> आपने अलग फ़ोल्डर लोड किया है; आपकी पोस्ट पुराने वाले के साथ सुरक्षित हैं। पुराना twtdash
        कार्ड न हटाएं: नई फ़ाइलें उसी के फ़ोल्डर में डालें और उस कार्ड को रीलोड करें।
      </>
    ),
  },
  permissions: {
    title: "twtdash किन चीज़ों तक पहुंचता है",
    lead: "twtdash जो भी अनुमति मांगता है, आसान शब्दों में। पूरी जानकारी प्राइवेसी पॉलिसी में है।",
  },
  more: {
    title: "काम की और बातें",
    items: [
      {
        id: "nvidia-key",
        q: "अपनी NVIDIA key से AI कैसे चालू करें?",
        a: (
          <>
            twtdash बिना AI के भी चलता है। AI से छंटाई, समरी और “पूछें” चाहिए, तो{" "}
            <a href="https://build.nvidia.com" className="link-inline" rel="noopener">
              build.nvidia.com
            </a>{" "}
            पर साइन इन करें, कोई भी मॉडल खोलें, <Kbd lang="en">Get API Key</Kbd> दबाएं और key कॉपी करें। यह <code className={code}>nvapi-</code> से
            शुरू होती है। twtdash में <Kbd>सेटिंग्स → AI फ़ीचर</Kbd> खोलें, <Kbd>फ़्री NVIDIA key</Kbd> चुनें और key पेस्ट करें। इसके बाद
            रिक्वेस्ट सीधे आपके ब्राउज़र से NVIDIA जाती हैं।
          </>
        ),
      },
      {
        id: "import",
        q: "दूसरे टूल की पोस्ट यहां कैसे लाएं?",
        a: (
          <>
            <Kbd>सेटिंग्स → डेटा और एक्सपोर्ट</Kbd> खोलें और <Kbd>दूसरे टूल से इंपोर्ट करें</Kbd> शुरू करें। ऐसी .csv, .tsv या .txt फ़ाइल चुनें
            जिसमें X की पोस्ट के लिंक हों, या लिंक पेस्ट करें। Excel फ़ाइल को पहले CSV में सेव कर लें। देखें कि twtdash को क्या मिला, कोई कॉलम
            ग़लत हो तो ठीक करें, फिर इंपोर्ट करें। इंपोर्ट को वापस लिया जा सकता है, और जो पोस्ट पहले से हैं उनमें सिर्फ़ जोड़ा जाता है, कुछ बदला नहीं
            जाता।
          </>
        ),
      },
      {
        id: "languages",
        q: "twtdash किन भाषाओं में है?",
        a: "एक्सटेंशन अंग्रेज़ी और हिन्दी में पूरा है। बांग्ला, मराठी, तेलुगु, तमिल, गुजराती, कन्नड़, मलयालम और पंजाबी बीटा में हैं।",
      },
      {
        id: "x-changes",
        q: "अगर X अपनी वेबसाइट बदल दे तो?",
        a: "नया वर्ज़न आने तक सिंक रुक सकता है। नया वर्ज़न आने पर एक्सटेंशन आपको बता देता है, और जो सिंक हो चुका है वह आपके ब्राउज़र में रहता है।",
      },
    ],
  },
  help: {
    title: "कहीं अटक गए?",
    body: SUPPORT_EMAIL ? (
      <>
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        पर लिखें या{" "}
        <a className="link-inline" href={CONTACT.href}>
          {CONTACT.label}
        </a>{" "}
        पर ईमेल करें — हम सेटअप में मदद करेंगे। हिन्दी में लिखें, चलेगा। {ISSUES_ARE_PUBLIC.hi}
      </>
    ) : (
      <>
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        पर लिखें — हम सेटअप में मदद करेंगे। हिन्दी में लिखें, चलेगा। {ISSUES_ARE_PUBLIC.hi}
      </>
    ),
    cta: { href: "/hi#features", label: "twtdash क्या-क्या करता है" },
  },
};

const COPY: Record<Locale, Copy> = { en: EN, hi: HI };

/** What can go wrong at a step, in the words that Chrome uses. */
function Trouble({ title, items }: { title: string; items: ReactNode[] }) {
  return (
    <Note>
      <p className="font-medium text-fg">{title}</p>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </Note>
  );
}

const Label = ({ browser, t }: { browser: Browser; t: Copy }) =>
  browser === "chrome" ? <DownloadLabel chrome={t.download.chrome} edge={t.download.edge} /> : t.download.firefox;

/** The download button for one browser, with its version and SHA-256 checksum. A phone has no use for the file. */
function DownloadWithChecksum({ browser, t, here, date }: { browser: Browser; t: Copy; here: string; date: string }) {
  const file = DOWNLOADS[browser];
  const name = file.split("/").pop()!;
  const button = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ButtonLink href={file} download>
        <Download aria-hidden="true" />
        <Label browser={browser} t={t} />
      </ButtonLink>
      <span className="text-[13.5px] text-muted">{t.release(RELEASE.version, date)}</span>
    </div>
  );
  return (
    <div className="space-y-3">
      <p className="phone-only font-medium text-fg">{here}</p>
      {/* Where “Download for Chrome” on the other pages lands, with the download on its way: this is the button they came for. */}
      <div className="desk-only">
        {browser === "chrome" ? (
          <AutoDownload file={file} t={t.auto}>
            {button}
          </AutoDownload>
        ) : (
          <div data-primary-cta="">{button}</div>
        )}
      </div>
      {/* Linked from the home page’s trust section (/install#verify), which opens it. */}
      <ChecksumDetails
        id={browser === "chrome" ? "verify" : "verify-firefox"}
        summary={
          <>
            <ChevronRight className="size-3.5 transition-transform duration-150 group-open:rotate-90" aria-hidden="true" />
            {t.sha.summary}
          </>
        }
      >
        <div className="mt-2 rounded-lg border border-line bg-inset p-3.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-2">{t.sha.label}</span>
            <CopyCode value={RELEASE.sha256[browser]} name={`SHA-256 ${name}`} labels={t.copyLabels} className="text-[12px]" />
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{t.sha.check}</p>
        </div>
      </ChecksumDetails>
    </div>
  );
}

export function InstallGuide({ locale }: { locale: Locale }) {
  const t = COPY[locale];
  const date = formatReleaseDate(locale);
  const notes = releaseNotes(locale);
  const dict = locale === "hi" ? hi : en;
  const url = `${SITE_URL}${locale === "hi" ? "/hi" : ""}/install`;
  const storesLive = Boolean(CHROME_STORE_URL || FIREFOX_ADDON_URL);

  return (
    <div className="container-page">
      <div className="mx-auto max-w-3xl pb-20 pt-12 sm:pb-28 sm:pt-14 lg:max-w-[62rem]">
        <header>
          <h1 className="text-balance text-[2.75rem] font-semibold leading-[0.98] tracking-[-0.05em] text-fg sm:text-[3.75rem]">{t.h1}</h1>
          <p className="mt-4 max-w-xl text-pretty text-[17px] leading-relaxed text-muted">{t.lead}</p>
          {/* Installing on a phone is impossible: there, the useful thing is to get this page onto a computer. */}
          <BrowserNotice t={dict.browser} className="mt-6" />
          <div className="phone-only mt-8" data-primary-cta="">
            <SendLink t={dict.send} url={url} />
          </div>
          {/* With a store listing its button is here. Without one the download is step 1 alone, a few lines down: one button, one way on. */}
          {storesLive ? (
            <>
              <div className="desk-only mt-8 flex flex-wrap gap-3" data-primary-cta="">
                {CHROME_STORE_URL ? (
                  <ButtonLink href={CHROME_STORE_URL} size="lg">
                    {t.store.chrome}
                  </ButtonLink>
                ) : null}
                {FIREFOX_ADDON_URL ? (
                  <ButtonLink href={FIREFOX_ADDON_URL} size="lg" variant="secondary">
                    {t.store.firefox}
                  </ButtonLink>
                ) : null}
              </div>
              <p className="mt-5 max-w-xl text-[14px] leading-relaxed text-muted">{t.store.note}</p>
            </>
          ) : null}
          <SyncStatus t={dict.syncStatus} className="mt-5" />
          {FIREFOX_ADDON_URL ? null : (
            <p className="desk-only off-firefox mt-2 max-w-xl text-[14.5px] leading-relaxed text-fg-2">{t.firefoxLimit}</p>
          )}
          <p className="mt-4 flex flex-wrap gap-x-5 text-[14px] sm:gap-y-2">
            <Link href={t.tryFirst.href} className="link-inline inline-flex min-h-11 items-center gap-1.5 sm:min-h-6">
              <Search className="size-4" aria-hidden="true" />
              {t.tryFirst.label}
            </Link>
            <a href="#permissions" className="link-inline inline-flex min-h-11 items-center gap-1.5 sm:min-h-6">
              <ShieldCheck className="size-4" aria-hidden="true" />
              {t.seeAccess}
            </a>
            <a
              href={t.otherLanguage.href}
              hrefLang={t.otherLanguage.lang}
              lang={t.otherLanguage.lang}
              className="link-inline inline-flex min-h-11 items-center gap-1.5 sm:min-h-6"
            >
              <Languages className="size-4" aria-hidden="true" />
              {t.otherLanguage.label}
            </a>
          </p>
        </header>

        <GuideSection id="chrome" title={t.chrome.title} lead={t.chrome.lead} className="mt-12 lg:mt-10">
          <PhoneFold label={t.fold(t.chrome.steps.length)}>
            <Steps>
              {t.chrome.steps.map((step, i) => (
                <Step key={step.title} n={i + 1} title={step.title} figure={step.figure}>
                  {i === 0 ? <DownloadWithChecksum browser="chrome" t={t} here={dict.send.here} date={date} /> : step.body}
                  {step.trouble ? <Trouble {...step.trouble} /> : null}
                  {i === 2 ? (
                    <Note icon={ShieldCheck}>
                      <span className="text-fg-2">{t.chrome.devModeSafe}</span>
                    </Note>
                  ) : null}
                </Step>
              ))}
            </Steps>
            <div className="mt-3">
              <Note icon={RefreshCw}>{t.chrome.updateNote}</Note>
            </div>
          </PhoneFold>
        </GuideSection>

        <GuideSection id="first-sync" title={t.firstSync.title} lead={t.firstSync.lead}>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-fg-2" data-x-rules="">
            {t.firstSync.rules}
          </p>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-fg-2">
            {t.firstSync.beta}
          </p>
          <PhoneFold label={t.fold(t.firstSync.steps.length)}>
            <Steps>
              {t.firstSync.steps.map((step, i) => (
                <Step key={step.title} n={i + 1} title={step.title} figure={step.figure}>
                  {step.body}
                </Step>
              ))}
            </Steps>
          </PhoneFold>
        </GuideSection>

        <GuideSection id="update" title={t.update.title} lead={t.update.lead}>
          <p className="mt-4 text-[14px] text-fg-2">
            {t.update.latest(RELEASE.version, date)}
            {notes ? <span className="text-muted"> {notes}</span> : null}
          </p>
          <div className="mt-6">
            <Note icon={ShieldCheck}>{t.update.backup}</Note>
          </div>
          <PhoneFold label={t.fold(t.update.steps.length)}>
            <Steps>
              {t.update.steps.map((step, i) => (
                <Step key={step.title} n={i + 1} title={step.title}>
                  {i === 0 ? (
                    <>
                      <p className="phone-only font-medium text-fg">{dict.send.here}</p>
                      <p className="desk-only flex flex-wrap gap-2">
                        {(["chrome", "firefox"] as const).map((browser) => (
                          <ButtonLink key={browser} href={DOWNLOADS[browser]} download variant="secondary" size="sm">
                            <Download aria-hidden="true" />
                            <Label browser={browser} t={t} />
                          </ButtonLink>
                        ))}
                      </p>
                    </>
                  ) : (
                    step.body
                  )}
                </Step>
              ))}
            </Steps>
            <div className="mt-3 space-y-3">
              <Note>{t.update.empty}</Note>
              <Note>{t.update.firefox}</Note>
            </div>
          </PhoneFold>
        </GuideSection>

        {/* After everything the other browsers need: few people take this way, and it only lasts until a restart. */}
        <GuideSection id="firefox" title={t.firefox.title} lead={t.firefox.lead}>
          <PhoneFold label={t.fold(t.firefox.steps.length)}>
            <Steps>
              {t.firefox.steps.map((step, i) => (
                <Step key={step.title} n={i + 1} title={step.title}>
                  {i === 0 ? <DownloadWithChecksum browser="firefox" t={t} here={dict.send.here} date={date} /> : null}
                  {step.body}
                </Step>
              ))}
            </Steps>
            <div className="mt-3">
              <Note>{t.firefox.note}</Note>
            </div>
          </PhoneFold>
        </GuideSection>

        <GuideSection id="permissions" title={t.permissions.title} lead={t.permissions.lead}>
          <div className="mt-8">
            <PermissionsList locale={locale} />
          </div>
        </GuideSection>

        <GuideSection id="more" title={t.more.title}>
          <dl className="mt-6 border-t border-line-strong">
            {t.more.items.map((item) => (
              <div key={item.id} id={item.id} className="scroll-mt-20 border-b border-line py-5">
                <dt className="text-[17px] font-medium leading-snug text-fg">{item.q}</dt>
                <dd className="mt-2 max-w-2xl text-pretty text-[15.5px] leading-relaxed text-fg-2">{item.a}</dd>
              </div>
            ))}
          </dl>
        </GuideSection>

        {/* At the end of a page a phone can only read: the way to the computer again. */}
        <div className="phone-only mt-14">
          <h2 className="text-[17px] font-semibold text-fg">{dict.send.here}</h2>
          <p className="mt-1 text-pretty text-[15px] leading-relaxed text-muted">{dict.send.text}</p>
          <a href={mailHref(dict.send.subject, dict.send.shareText, url)} data-send-again="" className={buttonClasses({ variant: "secondary", className: "mt-4 w-full max-w-xl" })}>
            <Mail aria-hidden="true" className="text-muted" />
            {dict.send.email}
          </a>
        </div>

        <section aria-labelledby="help-title" className="mt-14">
          <div className="sheet flex flex-col items-start gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <LifeBuoy className="mt-[3px] size-4 shrink-0 text-muted" aria-hidden="true" />
              <div>
                <h2 id="help-title" className="text-[15px] font-semibold text-fg">
                  {t.help.title}
                </h2>
                <p className="mt-1 text-[14px] text-muted">{t.help.body}</p>
              </div>
            </div>
            <ButtonLink href={t.help.cta.href} variant="secondary" size="md">
              {t.help.cta.label}
              <ArrowRight aria-hidden="true" />
            </ButtonLink>
          </div>
        </section>
      </div>
    </div>
  );
}
