import type { ReactNode } from "react";
import { Ban, Database, Globe, HardDrive, KeyRound, type LucideIcon } from "lucide-react";

/*
 * "Permissions in plain words", shared by /privacy, /hi/privacy, /install and
 * /hi/install. The list mirrors the extension's manifest
 * (apps/extension/wxt.config.ts): permissions storage + unlimitedStorage,
 * host access to x.com and twitter.com, and the optional NVIDIA host.
 * The extension's welcome screen links to /privacy#permissions.
 */

type Item = { icon: LucideIcon; name: string; code: string[]; body: ReactNode };

// Resets keep the legal pages' prose styles (list bullets, code chips, heading margins) out of this card.
const code = "bg-transparent p-0 font-mono text-[0.875em] text-fg-2";

const COPY: Record<"en" | "hi", { items: Item[]; notAsked: { title: string; body: ReactNode }; technical: string }> = {
  en: {
    technical: "In the manifest",
    items: [
      {
        icon: HardDrive,
        name: "Store data on this device",
        code: ["storage"],
        body: "Keeps your settings, sync progress and any keys you add in this browser’s extension storage. Your library itself is in the browser’s own database (IndexedDB), on this device.",
      },
      {
        icon: Database,
        name: "Room for a big library",
        code: ["unlimitedStorage"],
        body: "Lets a large library (10,000+ posts, with notes and tags) stay on your device without hitting the browser’s usual storage limit. It gives no access to anything else.",
      },
      {
        icon: Globe,
        name: "Read and change your data on x.com and twitter.com",
        code: ["https://x.com/*", "https://twitter.com/*"],
        body: (
          <>
            Browsers word it much like this when you install. On x.com, twtdash reads the posts X loads for you in memory; only
            the ones you bookmark (or like, if you turn that on) are saved, on your device. It also reads which X account is
            signed in, to save only your own likes, keep your accounts apart and go on with a sync after you log in, and stores your X handle and account
            number in this browser. “Change” covers the sync panel it shows on the page, opening and scrolling your
            bookmarks or likes page during a sync, opening X’s login page if you’re logged out, and pressing X’s own “Retry” button if X asks it to slow down. twtdash never posts,
            likes, follows or deletes anything on X.
          </>
        ),
      },
      {
        icon: KeyRound,
        name: "Talk to NVIDIA (optional)",
        code: ["https://integrate.api.nvidia.com/*"],
        body: "Only in the version from this website. Your browser asks you first, and only if you use AI with your own NVIDIA key. It lets posts go straight from your browser to NVIDIA. Say no and everything else keeps working.",
      },
    ],
    notAsked: {
      title: "What twtdash doesn’t ask for",
      body: "Access to other websites, your browsing history, your tabs, your browser’s own bookmarks, your location or your camera. The microphone is used only for voice search, when you tap the mic: your browser asks you first.",
    },
  },
  hi: {
    technical: "मैनिफ़ेस्ट में",
    items: [
      {
        icon: HardDrive,
        name: "इसी डिवाइस पर डेटा रखना",
        code: ["storage"],
        body: "आपकी सेटिंग्स, सिंक की प्रोग्रेस और आपकी जोड़ी हुई keys इसी ब्राउज़र के एक्सटेंशन स्टोरेज में रखता है। आपकी लाइब्रेरी ब्राउज़र के अपने डेटाबेस (IndexedDB) में, इसी डिवाइस पर रहती है।",
      },
      {
        icon: Database,
        name: "बड़ी लाइब्रेरी के लिए जगह",
        code: ["unlimitedStorage"],
        body: "बड़ी लाइब्रेरी (10,000+ पोस्ट, नोट्स और टैग के साथ) ब्राउज़र की सामान्य स्टोरेज सीमा में अटके बिना आपके डिवाइस पर रह सके। इससे किसी और चीज़ तक पहुंच नहीं मिलती।",
      },
      {
        icon: Globe,
        name: "x.com और twitter.com पर आपका डेटा पढ़ना और बदलना",
        code: ["https://x.com/*", "https://twitter.com/*"],
        body: (
          <>
            इंस्टॉल करते समय ब्राउज़र इसे लगभग इन्हीं शब्दों में दिखाते हैं। x.com पर twtdash उन पोस्ट को मेमोरी में पढ़ता है जो X आपके
            लिए लोड करता है; सेव सिर्फ़ वही होती हैं जिन्हें आप बुकमार्क करते हैं (या लाइक करते हैं, अगर आपने यह चालू किया हो),
            और वे भी आपके डिवाइस पर। यह यह भी पढ़ता है कि कौन-सा X अकाउंट साइन इन है, ताकि सिर्फ़ आपके अपने लाइक सेव
            हों, आपके अलग-अलग अकाउंट की पोस्ट अलग रहें और लॉग इन करने के बाद सिंक आगे बढ़ सके। आपका X हैंडल और अकाउंट नंबर इसी ब्राउज़र में सेव होते हैं।
            “बदलना” का मतलब: पेज पर सिंक का पैनल दिखाना, सिंक के दौरान आपका बुकमार्क या लाइक पेज खोलना और स्क्रॉल करना, लॉग इन न होने पर X का लॉगिन पेज खोलना, और X के धीमा करने को कहने पर
            X का अपना “Retry” बटन दबाना। twtdash X पर कभी कुछ पोस्ट, लाइक, फ़ॉलो या डिलीट नहीं करता।
          </>
        ),
      },
      {
        icon: KeyRound,
        name: "NVIDIA से जुड़ना (आपकी मर्ज़ी से)",
        code: ["https://integrate.api.nvidia.com/*"],
        body: "यह सिर्फ़ इस वेबसाइट वाले वर्शन में है। ब्राउज़र पहले आपसे पूछता है, और सिर्फ़ तब जब आप अपनी NVIDIA key से AI इस्तेमाल करें। इससे पोस्ट सीधे आपके ब्राउज़र से NVIDIA जाती हैं। मना कर दें तो बाकी सब चलता रहता है।",
      },
    ],
    notAsked: {
      title: "twtdash क्या नहीं मांगता",
      body: "दूसरी वेबसाइटों तक पहुंच, आपकी ब्राउज़िंग हिस्ट्री, आपके टैब, ब्राउज़र के अपने बुकमार्क, आपकी लोकेशन या आपका कैमरा। माइक्रोफ़ोन सिर्फ़ बोलकर खोजने के लिए इस्तेमाल होता है, जब आप माइक दबाते हैं — और ब्राउज़र पहले आपसे पूछता है।",
    },
  },
};

/** The four permissions in plain words, plus what twtdash never asks for. */
export function PermissionsList({ locale }: { locale: "en" | "hi" }) {
  const t = COPY[locale];
  return (
    <div>
      <ul className="list-none divide-y divide-line rounded-lg border border-line bg-panel pl-0">
        {t.items.map((item) => (
          <li key={item.name} className="mt-0 flex gap-3.5 p-5">
            <item.icon className="mt-[3px] size-4 shrink-0 text-muted" aria-hidden="true" />
            <div className="min-w-0">
              <h3 className="mt-0 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-fg">{item.name}</h3>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">{item.body}</p>
              <p className="mt-2 text-[12.5px] text-muted">
                <span>{t.technical}: </span>
                {item.code.map((c, i) => (
                  <span key={c}>
                    {i > 0 ? ", " : null}
                    <code lang="en" className={code}>
                      {c}
                    </code>
                  </span>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-3.5 rounded-lg border border-line bg-inset p-5">
        <Ban className="mt-[3px] size-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="mt-0 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-fg">{t.notAsked.title}</h3>
          <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">{t.notAsked.body}</p>
        </div>
      </div>
    </div>
  );
}
