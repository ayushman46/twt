import type { ReactNode } from "react";
import { ArrowRight, Download, Languages, Laptop, LifeBuoy, RefreshCw, ShieldCheck } from "lucide-react";
import { CopyCode, type CopyLabels } from "@/components/install/copy-button";
import {
  AddressBarFigure,
  ExtensionsPageFigure,
  FolderFigure,
  KeepInFrontFigure,
  PinFigure,
  WelcomeFigure,
} from "@/components/install/illustrations";
import { GuideSection, Kbd, Note, Step, Steps } from "@/components/install/steps";
import { PermissionsList } from "@/components/legal/permissions";
import { SendLink } from "@/components/landing/send-link";
import { ButtonLink } from "@/components/ui/button-link";
import { en } from "@/lib/i18n/en";
import { hi } from "@/lib/i18n/hi";
import { formatReleaseDate, RELEASE } from "@/lib/release";
import { CHROME_STORE_URL, CONTACT, DOWNLOADS, FIREFOX_ADDON_URL, SITE_URL, SUPPORT_EMAIL, SUPPORT_LABEL, SUPPORT_URL } from "@/lib/site";

/*
 * The install guide, in English (/install) and हिन्दी (/hi/install). One
 * component so both languages always describe the same steps; the copy for
 * each language is below. Labels of Chrome's own UI ("Developer mode",
 * "Load unpacked") stay as Chrome shows them; twtdash's own labels match the
 * extension in that language ("Sync bookmarks" / "बुकमार्क सिंक करें").
 */

type Locale = "en" | "hi";
type Browser = "chrome" | "firefox";
type StepCopy = { title: string; body: ReactNode; figure?: ReactNode };

const code = "font-mono text-[0.9em] text-fg-2";

interface Copy {
  h1: string;
  lead: string;
  download: { chrome: string; firefox: string };
  store: { chrome: string; firefox: string; note: string };
  manualNote: (version: string, date: string) => ReactNode;
  seeAccess: string;
  otherLanguage: { href: string; lang: string; label: string };
  phone?: string;
  cards: Record<Browser, { kicker: string; title: string; cta: string }>;
  release: (version: string, date: string) => string;
  sha: { label: string; check: ReactNode };
  copyLabels: CopyLabels;
  chrome: { title: string; lead: string; steps: StepCopy[]; devModeSafe: string; updateNote: ReactNode };
  firefox: { title: string; lead: (signed: boolean) => ReactNode; steps: StepCopy[]; note: ReactNode };
  firstSync: { title: string; lead: string; steps: StepCopy[] };
  update: { title: string; lead: string; latest: (version: string, date: string) => string; steps: StepCopy[]; firefox: ReactNode; backup: ReactNode };
  permissions: { title: string; lead: string };
  help: { title: string; body: ReactNode; cta: { href: string; label: string } };
}

const EN: Copy = {
  h1: "Install twtdash in two minutes",
  lead: "twtdash works in Chrome, Edge, Brave, Arc, Opera and Firefox. No account, no API keys: install it, then run your first sync.",
  download: { chrome: "Download for Chrome", firefox: "Download for Firefox" },
  store: { chrome: "Add from Chrome Web Store", firefox: "Add from Firefox Add-ons", note: "Prefer to install by hand? Manual steps are below." },
  manualNote: (version, date) => (
    <>
      twtdash isn’t in the Chrome Web Store yet, so this is a manual install: about 2 minutes with the steps below. Version{" "}
      {version}, released {date}.
    </>
  ),
  seeAccess: "See what twtdash can access",
  phone: "twtdash is an extension for laptop and desktop browsers; it can’t be installed on a phone. Bookmarks you make in the X app sync to your computer.",
  otherLanguage: { href: "/hi/install", lang: "hi", label: "यह गाइड हिन्दी में पढ़ें" },
  cards: {
    chrome: { kicker: "Chromium browsers", title: "Chrome, Edge, Brave, Arc & Opera", cta: "Use the Chrome build" },
    firefox: { kicker: "Firefox", title: "Firefox (desktop)", cta: "Use the Firefox build" },
  },
  release: (version, date) => `Version ${version} · released ${date}`,
  sha: {
    label: "SHA-256",
    check: (
      <>
        Optional: to check the download, run <code className={code}>Get-FileHash</code> on the zip in PowerShell (Windows) or{" "}
        <code className={code}>shasum -a 256</code> in Terminal (Mac). The result should match.
      </>
    ),
  },
  copyLabels: { lang: "en", copy: "Copy", copied: "Copied", announce: "Copied to clipboard" },
  chrome: {
    title: "Manual install: Chrome, Edge, Brave, Arc & Opera",
    lead: "Load twtdash from a folder on your computer. It takes about two minutes.",
    devModeSafe: "Developer mode only lets Chrome load an extension from a folder; it changes nothing else on your computer. Only load extensions you trust, and you can check this one against the published checksum.",
    steps: [
      { title: "Download the Chrome build", body: null },
      {
        title: "Unzip it",
        body: (
          <p>
            On Windows, right-click the zip and choose <Kbd>Extract All</Kbd>; on a Mac, double-click it. Keep the folder
            somewhere safe, for example <code className={code}>Documents/twtdash</code>: Chrome loads twtdash from it, so
            don’t delete or move it afterwards.
          </p>
        ),
        figure: <FolderFigure folder={["Documents", "twtdash"]} />,
      },
      {
        title: "Open the extensions page",
        body: (
          <>
            <p>Paste this into the address bar:</p>
            <p>
              <CopyCode value="chrome://extensions" />
            </p>
            <p className="text-[14px]">
              Edge, Brave and Opera have their own address: <code className={code}>edge://extensions</code>,{" "}
              <code className={code}>brave://extensions</code>, <code className={code}>opera://extensions</code>.
            </p>
          </>
        ),
        figure: <AddressBarFigure url="chrome://extensions" />,
      },
      {
        title: "Turn on Developer mode",
        body: (
          <p>
            Flip the <Kbd>Developer mode</Kbd> switch. It’s in the top-right corner in Chrome (in Edge, look in the left
            sidebar).
          </p>
        ),
        figure: <ExtensionsPageFigure focus="developer-mode" />,
      },
      {
        title: "Click “Load unpacked”",
        body: (
          <p>
            Choose <Kbd>Load unpacked</Kbd> and select the folder you unzipped, the one that contains{" "}
            <code className={code}>manifest.json</code>.
          </p>
        ),
        figure: <ExtensionsPageFigure focus="load-unpacked" />,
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
    ],
    updateNote: (
      <>
        Manual installs don’t update by themselves. twtdash tells you when a new version is out, and{" "}
        <a href="#update" className="link-inline">
          updating takes a minute
        </a>
        . Your library is kept.
      </>
    ),
  },
  firefox: {
    title: "Manual install: Firefox",
    lead: (signed) =>
      signed ? (
        <>
          The easiest way is the{" "}
          <a href={FIREFOX_ADDON_URL} className="link-inline">
            signed add-on on Firefox Add-ons
          </a>
          . To try a build by hand, load it as a temporary add-on.
        </>
      ) : (
        "Until the signed add-on is available, load twtdash as a temporary add-on."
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
            your toolbar right away.
          </p>
        ),
      },
    ],
    note: (
      <>
        Firefox removes temporary add-ons when it restarts. For a permanent install, use the signed{" "}
        <code className={code}>.xpi</code> when it’s available{FIREFOX_ADDON_URL ? " from Firefox Add-ons" : ""}. Opening it in Firefox
        installs twtdash for good.
      </>
    ),
  },
  firstSync: {
    title: "Your first sync",
    lead: "twtdash reads X’s own page data, so there’s no API key or paid X plan involved.",
    steps: [
      {
        title: "A welcome tab opens",
        body: (
          <p>
            As soon as twtdash is installed, it opens a welcome tab by itself. Make sure you’re logged in to x.com in this same
            browser; twtdash never asks for your password.
          </p>
        ),
      },
      {
        title: "Click “Sync bookmarks”",
        body: (
          <p>
            twtdash opens your X bookmarks in a new tab and scrolls through them for you. Closed the welcome tab? Click the
            twtdash icon in your toolbar and choose <Kbd>Sync bookmarks</Kbd> there.
          </p>
        ),
        figure: <WelcomeFigure tab="twtdash" title="Welcome to twtdash" button="Sync bookmarks" />,
      },
      {
        title: "Keep the X tab open and in front until it finishes",
        body: (
          <p>
            Browsers slow down tabs you aren’t looking at, so stay on the X tab while it scrolls (other windows are fine). It
            takes about a minute per 1,000 bookmarks, and the twtdash panel on the page tells you when it’s done.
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
        title: "Explore your library",
        body: (
          <p>
            Search, filter by category, tag and star. From now on, posts you bookmark on X show up in twtdash instantly. Later,
            the twtdash icon runs a quick sync (only what’s new) or a full sync, and can import your Likes too.
          </p>
        ),
      },
    ],
  },
  update: {
    title: "Updating twtdash",
    lead: "Store installs update by themselves. A manual install doesn’t, so twtdash checks this site once a day and tells you when a new version is out.",
    latest: (version, date) => `Latest version: ${version}, released ${date}.`,
    steps: [
      { title: "Download the new zip", body: null },
      {
        title: "Unzip it into the same folder",
        body: (
          <p>
            Replace the files in the twtdash folder you loaded before. Use the same folder: Chrome treats a different folder as
            a new extension, with an empty library.
          </p>
        ),
      },
      {
        title: "Reload twtdash",
        body: (
          <p>
            Open <code className={code}>chrome://extensions</code> and click the reload icon on the twtdash card. Your library
            and settings stay as they were.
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
        Want to be extra safe? Export a backup first: in twtdash, open <Kbd>Settings → Data &amp; export</Kbd> and choose{" "}
        <Kbd>Full backup</Kbd>.
      </>
    ),
  },
  permissions: {
    title: "What twtdash can access",
    lead: "Every permission twtdash asks for, in plain words. The privacy policy has the full details.",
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
        , and we’ll help you get set up.
      </>
    ) : (
      <>
        Open an issue on{" "}
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        and we’ll help you get set up.
      </>
    ),
    cta: { href: "/#features", label: "See what twtdash can do" },
  },
};

const HI: Copy = {
  h1: "twtdash, बस दो मिनट में",
  lead: "twtdash Chrome, Edge, Brave, Arc, Opera और Firefox में चलता है। न अकाउंट, न API key — इंस्टॉल करें और पहली सिंक चलाएं।",
  download: { chrome: "Chrome के लिए डाउनलोड करें", firefox: "Firefox के लिए डाउनलोड करें" },
  store: { chrome: "Chrome Web Store से जोड़ें", firefox: "Firefox Add-ons से जोड़ें", note: "ख़ुद इंस्टॉल करना चाहें तो नीचे स्टेप दिए हैं।" },
  manualNote: (version, date) => (
    <>
      twtdash अभी Chrome Web Store पर नहीं है, इसलिए इसे मैन्युअल इंस्टॉल करना होता है: नीचे दिए स्टेप से लगभग 2 मिनट। वर्ज़न{" "}
      {version}, {date} को जारी।
    </>
  ),
  seeAccess: "twtdash किन चीज़ों तक पहुंचता है",
  otherLanguage: { href: "/install", lang: "en", label: "Read this guide in English" },
  phone: "twtdash लैपटॉप या कंप्यूटर के ब्राउज़र का एक्सटेंशन है, फ़ोन पर इंस्टॉल नहीं होता। X ऐप में किए गए आपके बुकमार्क कंप्यूटर पर सिंक हो जाते हैं।",
  cards: {
    chrome: { kicker: "Chromium ब्राउज़र", title: "Chrome, Edge, Brave, Arc और Opera", cta: "Chrome वाला बिल्ड" },
    firefox: { kicker: "Firefox", title: "Firefox (डेस्कटॉप)", cta: "Firefox वाला बिल्ड" },
  },
  release: (version, date) => `वर्ज़न ${version} · ${date} को जारी`,
  sha: {
    label: "SHA-256",
    check: (
      <>
        चाहें तो डाउनलोड जांच लें: Windows के PowerShell में ज़िप पर <code className={code}>Get-FileHash</code> चलाएं, या Mac के
        Terminal में <code className={code}>shasum -a 256</code>। नतीजा इससे मेल खाना चाहिए।
      </>
    ),
  },
  copyLabels: { lang: "hi", copy: "कॉपी करें", copied: "कॉपी हो गया", announce: "क्लिपबोर्ड पर कॉपी हो गया" },
  chrome: {
    title: "Chrome, Edge, Brave, Arc और Opera",
    lead: "twtdash को अपने कंप्यूटर के एक फ़ोल्डर से लोड करें — लगभग दो मिनट लगते हैं।",
    devModeSafe: "Developer mode बस Chrome को किसी फ़ोल्डर से एक्सटेंशन लोड करने देता है; इससे आपका कंप्यूटर कम सुरक्षित नहीं होता।",
    steps: [
      { title: "Chrome वाला बिल्ड डाउनलोड करें", body: null },
      {
        title: "ज़िप खोलें",
        body: (
          <p>
            Windows में ज़िप पर राइट-क्लिक करके <Kbd lang="en">Extract All</Kbd> चुनें; Mac पर उस पर डबल-क्लिक करें। फ़ोल्डर को
            किसी सुरक्षित जगह रखें, जैसे <code className={code}>Documents/twtdash</code>। Chrome इसी फ़ोल्डर से twtdash चलाता है,
            इसलिए बाद में इसे डिलीट न करें और न ही कहीं और ले जाएं।
          </p>
        ),
        figure: <FolderFigure folder={["Documents", "twtdash"]} />,
      },
      {
        title: "एक्सटेंशन पेज खोलें",
        body: (
          <>
            <p>यह एड्रेस बार में पेस्ट करें:</p>
            <p>
              <CopyCode value="chrome://extensions" labels={{ lang: "hi", copy: "कॉपी करें", copied: "कॉपी हो गया", announce: "क्लिपबोर्ड पर कॉपी हो गया" }} />
            </p>
            <p className="text-[14px]">
              Edge, Brave और Opera में: <code className={code}>edge://extensions</code>, <code className={code}>brave://extensions</code>,{" "}
              <code className={code}>opera://extensions</code>।
            </p>
          </>
        ),
        figure: <AddressBarFigure url="chrome://extensions" />,
      },
      {
        title: "Developer mode चालू करें",
        body: (
          <p>
            <Kbd lang="en">Developer mode</Kbd> (डेवलपर मोड) का स्विच चालू करें। Chrome में यह ऊपर दाईं ओर है (Edge में बाईं
            ओर के साइडबार में)।
          </p>
        ),
        figure: <ExtensionsPageFigure focus="developer-mode" />,
      },
      {
        title: "“Load unpacked” पर क्लिक करें",
        body: (
          <p>
            <Kbd lang="en">Load unpacked</Kbd> चुनें और वह फ़ोल्डर चुनें जिसमें ज़िप खोली थी — वही जिसमें{" "}
            <code className={code}>manifest.json</code> है।
          </p>
        ),
        figure: <ExtensionsPageFigure focus="load-unpacked" />,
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
    ],
    updateNote: (
      <>
        मैन्युअल इंस्टॉल अपने-आप अपडेट नहीं होता। नया वर्ज़न आने पर twtdash आपको बता देता है, और{" "}
        <a href="#update" className="link-inline">
          अपडेट करने में एक मिनट लगता है
        </a>
        । आपकी लाइब्रेरी सुरक्षित रहती है।
      </>
    ),
  },
  firefox: {
    title: "Firefox (डेस्कटॉप)",
    lead: (signed) =>
      signed ? (
        <>
          सबसे आसान तरीका:{" "}
          <a href={FIREFOX_ADDON_URL} className="link-inline">
            Firefox Add-ons पर साइन किया हुआ ऐड-ऑन
          </a>
          । ख़ुद आज़माना हो तो इसे टेम्पररी ऐड-ऑन की तरह लोड करें।
        </>
      ) : (
        "साइन किया हुआ ऐड-ऑन आने तक twtdash को टेम्पररी ऐड-ऑन की तरह लोड करें।"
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
                labels={{ lang: "hi", copy: "कॉपी करें", copied: "कॉपी हो गया", announce: "क्लिपबोर्ड पर कॉपी हो गया" }}
              />
            </p>
          </>
        ),
      },
      {
        title: "“Load Temporary Add-on…” पर क्लिक करें",
        body: (
          <p>
            फिर खोले गए फ़ोल्डर के अंदर <code className={code}>manifest.json</code> फ़ाइल चुनें। twtdash तुरंत टूलबार में दिखने
            लगेगा।
          </p>
        ),
      },
    ],
    note: "Firefox रीस्टार्ट होने पर टेम्पररी ऐड-ऑन हट जाते हैं। हमेशा के लिए इंस्टॉल करने के लिए साइन किया हुआ वर्ज़न आने पर उसे इस्तेमाल करें।",
  },
  firstSync: {
    title: "आपकी पहली सिंक",
    lead: "twtdash X का अपना पेज डेटा पढ़ता है — न API key चाहिए, न पेड X प्लान।",
    steps: [
      {
        title: "वेलकम टैब अपने-आप खुलता है",
        body: (
          <p>
            इंस्टॉल होते ही twtdash अपने-आप एक वेलकम टैब खोलता है। देख लें कि इसी ब्राउज़र में x.com पर आप लॉग इन हैं; twtdash
            कभी आपका पासवर्ड नहीं मांगता।
          </p>
        ),
      },
      {
        title: "“बुकमार्क सिंक करें” दबाएं",
        body: (
          <p>
            twtdash आपके X बुकमार्क एक नए टैब में खोलकर आपके लिए स्क्रॉल करता है। वेलकम टैब बंद हो गया? टूलबार में twtdash आइकन
            पर क्लिक करें और वहां <Kbd>बुकमार्क सिंक करें</Kbd> चुनें।
          </p>
        ),
        figure: <WelcomeFigure tab="twtdash" title="twtdash में आपका स्वागत है" button="बुकमार्क सिंक करें" />,
      },
      {
        title: "सिंक पूरी होने तक X वाला टैब खुला और सामने रखें",
        body: (
          <p>
            जो टैब आप नहीं देख रहे, ब्राउज़र उसे धीमा कर देता है, इसलिए स्क्रॉल होते समय X वाले टैब पर ही रहें (दूसरी विंडो
            इस्तेमाल कर सकते हैं)। हर 1,000 बुकमार्क में लगभग एक मिनट लगता है, और पेज पर twtdash का पैनल बता देता है कि सिंक पूरी
            हो गई।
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
        title: "अपनी लाइब्रेरी देखें, हिन्दी में भी",
        body: (
          <p>
            खोजें, कैटेगरी से फ़िल्टर करें, टैग और स्टार करें। twtdash आपके ब्राउज़र की भाषा अपने-आप पकड़ लेता है; चाहें तो
            सेटिंग्स में जाकर हिन्दी चुनें। AI के लिए{" "}
            <a href="/hi#nvidia-key" className="link-inline">
              मुफ़्त NVIDIA key
            </a>{" "}
            लगाएं। इसके बाद X पर बुकमार्क की गई हर पोस्ट तुरंत twtdash में आ जाती है।
          </p>
        ),
      },
    ],
  },
  update: {
    title: "twtdash अपडेट करना",
    lead: "स्टोर से इंस्टॉल किया एक्सटेंशन अपने-आप अपडेट होता है। मैन्युअल इंस्टॉल नहीं होता, इसलिए twtdash दिन में एक बार यह साइट देखता है और नया वर्ज़न आने पर आपको बता देता है।",
    latest: (version, date) => `सबसे नया वर्ज़न: ${version}, ${date} को जारी।`,
    steps: [
      { title: "नई ज़िप डाउनलोड करें", body: null },
      {
        title: "उसी फ़ोल्डर में खोलें",
        body: (
          <p>
            जिस twtdash फ़ोल्डर से पहले लोड किया था, उसकी फ़ाइलें नई फ़ाइलों से बदल दें। फ़ोल्डर वही रखें: अलग फ़ोल्डर को Chrome
            नया एक्सटेंशन मानता है, जिसकी लाइब्रेरी ख़ाली होती है।
          </p>
        ),
      },
      {
        title: "twtdash रीलोड करें",
        body: (
          <p>
            <code className={code}>chrome://extensions</code> खोलें और twtdash कार्ड पर रीलोड वाला आइकन दबाएं। आपकी लाइब्रेरी और
            सेटिंग्स जैसी थीं वैसी ही रहती हैं।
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
        और भी सावधानी चाहिए? पहले बैकअप ले लें: twtdash में <Kbd>सेटिंग्स → डेटा और एक्सपोर्ट</Kbd> खोलें और{" "}
        <Kbd>पूरा बैकअप</Kbd> चुनें।
      </>
    ),
  },
  permissions: {
    title: "twtdash किन चीज़ों तक पहुंचता है",
    lead: "twtdash जो भी अनुमति मांगता है, आसान शब्दों में। पूरी जानकारी प्राइवेसी पॉलिसी में है।",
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
        पर ईमेल करें — हम सेटअप में मदद करेंगे। हिन्दी में लिखें, चलेगा।
      </>
    ) : (
      <>
        <a className="link-inline" href={SUPPORT_URL}>
          {SUPPORT_LABEL}
        </a>{" "}
        पर लिखें — हम सेटअप में मदद करेंगे। हिन्दी में लिखें, चलेगा।
      </>
    ),
    cta: { href: "/hi#features", label: "twtdash क्या-क्या करता है" },
  },
};

const COPY: Record<Locale, Copy> = { en: EN, hi: HI };

/** The download button for one browser, with its version and SHA-256 checksum. */
function DownloadWithChecksum({ browser, t, date }: { browser: Browser; t: Copy; date: string }) {
  const file = DOWNLOADS[browser];
  const name = file.split("/").pop()!;
  return (
    <div className="space-y-3">
      <p>
        <ButtonLink href={file} download variant="secondary" size="sm">
          <Download aria-hidden="true" />
          <span lang="en">{name}</span>
        </ButtonLink>
      </p>
      {/* Linked from the home page’s trust section (/install#verify). */}
      <div id={browser === "chrome" ? "verify" : "verify-firefox"} className="rounded-lg border border-line bg-inset p-3.5 text-[13.5px]">
        <p className="text-muted">{t.release(RELEASE.version, date)}</p>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-2">{t.sha.label}</span>
          <CopyCode value={RELEASE.sha256[browser]} name={`SHA-256 ${name}`} labels={t.copyLabels} className="text-[12px]" />
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{t.sha.check}</p>
      </div>
    </div>
  );
}

export function InstallGuide({ locale }: { locale: Locale }) {
  const t = COPY[locale];
  const date = formatReleaseDate(locale);
  const storesLive = Boolean(CHROME_STORE_URL || FIREFOX_ADDON_URL);

  return (
    <div className="container-page">
      <div className="mx-auto max-w-3xl pb-20 pt-12 sm:pb-28 sm:pt-20">
        <header>
          <h1 className="text-balance text-[2.75rem] font-semibold leading-[0.98] tracking-[-0.05em] text-fg sm:text-[4.5rem]">{t.h1}</h1>
          <p className="mt-4 max-w-xl text-pretty text-[17px] leading-relaxed text-muted">{t.lead}</p>
          {/* Installing on a phone is impossible: there, the useful thing is to get this page onto a computer. */}
          <div className="mt-8" data-primary-cta="">
            <SendLink t={(locale === "hi" ? hi : en).send} url={`${SITE_URL}${locale === "hi" ? "/hi" : ""}/install`} />
          </div>
          <div className="hidden gap-3 md:flex">
            {CHROME_STORE_URL ? (
              <ButtonLink href={CHROME_STORE_URL} size="lg">
                {t.store.chrome}
              </ButtonLink>
            ) : (
              <ButtonLink href={DOWNLOADS.chrome} download size="lg">
                <Download aria-hidden="true" />
                {t.download.chrome}
              </ButtonLink>
            )}
            {FIREFOX_ADDON_URL ? (
              <ButtonLink href={FIREFOX_ADDON_URL} size="lg" variant="secondary">
                {t.store.firefox}
              </ButtonLink>
            ) : (
              <ButtonLink href={DOWNLOADS.firefox} download size="lg" variant="secondary">
                <Download aria-hidden="true" />
                {t.download.firefox}
              </ButtonLink>
            )}
          </div>
          <p className="mt-5 max-w-xl text-[14px] leading-relaxed text-muted">
            {storesLive ? t.store.note : t.manualNote(RELEASE.version, date)}
          </p>
          <p className="mt-3 flex flex-wrap gap-x-5 text-[14px] sm:gap-y-2">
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

        {t.phone ? (
          <div className="mt-12">
            <Note icon={Laptop}>{t.phone}</Note>
          </div>
        ) : null}

        <div className={`${t.phone ? "mt-3" : "mt-12"} grid gap-3 sm:grid-cols-2`}>
          {(["chrome", "firefox"] as const).map((browser) => (
            <a
              key={browser}
              href={`#${browser}`}
              className="sheet group p-5 transition-colors duration-150 hover:border-line-strong"
            >
              <p className="text-[13px] text-muted">{t.cards[browser].kicker}</p>
              <p className="mt-1 text-[15px] font-medium text-fg">{t.cards[browser].title}</p>
              <p className="mt-1 flex items-center gap-1 text-[13.5px] text-muted">
                {t.cards[browser].cta}
                <ArrowRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
              </p>
            </a>
          ))}
        </div>

        <GuideSection id="chrome" title={t.chrome.title} lead={t.chrome.lead}>
          <Steps>
            {t.chrome.steps.map((step, i) => (
              <Step key={step.title} n={i + 1} title={step.title} figure={step.figure}>
                {i === 0 ? <DownloadWithChecksum browser="chrome" t={t} date={date} /> : step.body}
                {i === 3 ? (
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
        </GuideSection>

        <GuideSection id="firefox" title={t.firefox.title} lead={t.firefox.lead(Boolean(FIREFOX_ADDON_URL))}>
          <Steps>
            {t.firefox.steps.map((step, i) => (
              <Step key={step.title} n={i + 1} title={step.title}>
                {i === 0 ? <DownloadWithChecksum browser="firefox" t={t} date={date} /> : null}
                {step.body}
              </Step>
            ))}
          </Steps>
          <div className="mt-3">
            <Note>{t.firefox.note}</Note>
          </div>
        </GuideSection>

        <GuideSection id="first-sync" title={t.firstSync.title} lead={t.firstSync.lead}>
          <Steps>
            {t.firstSync.steps.map((step, i) => (
              <Step key={step.title} n={i + 1} title={step.title} figure={step.figure}>
                {step.body}
              </Step>
            ))}
          </Steps>
        </GuideSection>

        <GuideSection id="update" title={t.update.title} lead={t.update.lead}>
          <p className="mt-4 text-[14px] text-fg-2">
            {t.update.latest(RELEASE.version, date)}
            {RELEASE.notes ? <span className="text-muted"> {RELEASE.notes}</span> : null}
          </p>
          <Steps>
            {t.update.steps.map((step, i) => (
              <Step key={step.title} n={i + 1} title={step.title}>
                {i === 0 ? (
                  <p className="flex flex-wrap gap-2">
                    {(["chrome", "firefox"] as const).map((browser) => (
                      <ButtonLink key={browser} href={DOWNLOADS[browser]} download variant="secondary" size="sm">
                        <Download aria-hidden="true" />
                        <span lang="en">{DOWNLOADS[browser].split("/").pop()}</span>
                      </ButtonLink>
                    ))}
                  </p>
                ) : (
                  step.body
                )}
              </Step>
            ))}
          </Steps>
          <div className="mt-3 space-y-3">
            <Note>{t.update.firefox}</Note>
            <Note icon={ShieldCheck}>{t.update.backup}</Note>
          </div>
        </GuideSection>

        <GuideSection id="permissions" title={t.permissions.title} lead={t.permissions.lead}>
          <div className="mt-8">
            <PermissionsList locale={locale} />
          </div>
        </GuideSection>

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
