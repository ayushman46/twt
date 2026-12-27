import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@twtdash/shared";
import { LegalPage } from "@/components/legal/legal-page";
import { PermissionsList } from "@/components/legal/permissions";
import { pageMetadata } from "@/lib/metadata";
import { CONTACT, contactNote, GRIEVANCE_OFFICER, LEGAL_EFFECTIVE_DATE, PUBLISHER_NAME, SITE_URL, storeLive } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  description:
    "How twtdash handles your data: your library stays in your browser, nothing from X is saved until you agree, and AI is optional and off by default.",
  path: "/privacy",
  translated: "/privacy",
});

/** Where privacy requests go: the support email once lib/site.ts has one, else GitHub Issues. */
const mail = <a href={CONTACT.href}>{CONTACT.label}</a>;

const grievance = GRIEVANCE_OFFICER.name && GRIEVANCE_OFFICER.email ? GRIEVANCE_OFFICER : null;

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      effectiveDate={LEGAL_EFFECTIVE_DATE}
      intro={
        <p>
          twtdash is local-first. Your bookmarks, notes and settings live in your own browser. We don&apos;t run accounts,
          we don&apos;t use analytics or ads, and we never sell data. This policy explains exactly what the twtdash browser
          extension and the {SITE_URL.replace(/^https?:\/\//, "")} website handle, and when anything leaves your device.
        </p>
      }
    >
      <h2 id="summary">Summary</h2>
      <ul>
        <li>
          <strong>Your library is stored locally</strong> in your browser (IndexedDB and the extension&apos;s own storage).
          It is not uploaded to us.
        </li>
        <li>
          <strong>Nothing from X is saved until you agree.</strong> The Welcome screen says what twtdash reads and where it
          is kept, and saving starts only when you press the button there. If you update from an older version, the same text
          and button are on the dashboard. <a href="#consent">How that works</a>.
        </li>
        <li>
          <strong>The extension reads pages only on x.com and twitter.com.</strong> There it reads the posts X loads for you
          in memory, and which X account is signed in. It saves the posts you bookmark (or like, if you turn that on), your X
          handle and your X account number, all in this browser. <a href="#permissions">Every permission in plain words</a>.
        </li>
        <li>
          <strong>No analytics, no ads, no tracking, and we never sell your data.</strong>
        </li>
        <li>
          <strong>Pictures and videos load from X.</strong> When you look at saved posts, your browser fetches their media
          from X&apos;s servers, which shows X your IP address. <a href="#media-from-x">How that works</a>.
        </li>
        <li>
          <strong>Authors of papers are looked up only when you ask.</strong> The DOIs of the papers you cite then go to
          Crossref and DataCite. <a href="#paper-authors">What they receive</a>.
        </li>
        <li>
          <strong>From a browser store:</strong>{" "}
          {storeLive("chrome") || storeLive("firefox") ? null : <>twtdash isn&apos;t in any browser store at the moment. In the version made for one, </>}
          the browser updates twtdash. That version has no AI features and doesn&apos;t ask our website for new versions.
        </li>
        <li>
          <strong>From this website:</strong> once a day twtdash asks this website for the latest version number, and you can
          turn that off. AI is off by default; with your own NVIDIA API key, the text of posts goes from your browser straight
          to NVIDIA. <a href="#versions">The two versions compared</a>.
        </li>
      </ul>

      <h2 id="who-we-are">Who we are</h2>
      <p>
        &ldquo;{BRAND.name}&rdquo;, &ldquo;we&rdquo; and &ldquo;us&rdquo; refer to{" "}
        {PUBLISHER_NAME ? <>{PUBLISHER_NAME}, the publisher of</> : "the makers of"} the twtdash browser extension, and of
        the website and API at <a href={SITE_URL}>{SITE_URL.replace(/^https?:\/\//, "")}</a>. You can reach us about anything
        in this policy at {mail}.{contactNote("en")}
      </p>

      <h2 id="consent">You agree before anything is saved</h2>
      <p>
        The first time twtdash opens, its Welcome screen says what it reads on X, what it saves and where. Until you press{" "}
        <strong>Sync bookmarks</strong> there, twtdash saves nothing from X: no posts, no handle and no account number. Looking
        at the sample data, restoring a backup or importing a file doesn&apos;t count as agreeing.
      </p>
      <p>
        After you agree, twtdash saves the posts in your bookmarks during a sync, and new ones as you bookmark them on X in
        this browser. Likes are saved only if you import them or turn that on in Settings. To stop all of it, use
        &ldquo;Delete everything&rdquo; in Settings → Data &amp; export, after which twtdash asks again before it saves anything,
        or remove the extension. X tabs that are already open may keep loaded posts in memory until you reload or close them.
      </p>
      <p>
        Older versions didn&apos;t ask first and saved new bookmarks from the moment they were installed. When you update from
        one, twtdash shows you the same text once and saves nothing new from X until you agree.
      </p>

      <h2 id="data-the-extension-handles">Data the extension handles</h2>
      <p>To do its job, the extension works with the following information:</p>
      <ul>
        <li>
          <strong>Bookmarked and liked posts you sync</strong> — post text, author name and handle, profile image links,
          media and link previews, links, post dates, engagement counts (such as likes and reposts), and the names of any X Premium bookmark folders. Likes are only
          saved if you choose that.
        </li>
        <li>
          <strong>Which X account is yours</strong> — your X handle, read from the page, and your X account number, read from
          a cookie X sets (<code>twid</code>). twtdash uses them to open your own likes page, to keep apart the posts of
          different accounts, and to notice that you have logged in, so that a sync you started can go on. The handle and the number are stored in this browser, the number with each post you saved. The
          cookie itself is not kept or sent anywhere.
        </li>
        <li>
          <strong>What you add in twtdash</strong> — categories (including custom categories and their keywords),
          collections, tags, private notes, saved searches, star, archive and read states, and which links on the Shelf you marked as read. twtdash also keeps your Recall progress, your
          sync history and your last 20 Ask questions with their answers.
        </li>
        <li>
          <strong>Details of papers</strong> — if you <a href="#paper-authors">look up the authors</a> of papers on your
          Shelf, the answers, and when each paper was asked about.
        </li>
        <li>
          <strong>Settings</strong> — your preferences, whether the hint for your first search was shown, the number of your posts with a checksum that shows after an update whether your library is unchanged and, in the version from this website, your own NVIDIA API key if you
          add one. If you added <a href="#license-keys">a license key in an older version</a>, also that key and its details.
        </li>
      </ul>
      <p>
        twtdash has no accounts of its own and never asks for your X password: if you&apos;re logged out of X, you log in on
        X&apos;s own page. It does not save your direct messages, and it does not read your browsing on any other website.
      </p>

      <h2 id="where-data-is-stored">Where your data is stored</h2>
      <p>
        All of the above is stored locally on your device, in your browser&apos;s IndexedDB and the extension&apos;s
        storage area (<code>chrome.storage</code> / <code>browser.storage</code>). twtdash has no user accounts and no
        server-side database of bookmarks, so we cannot see, access or recover your library. Categorization runs on your
        device unless you turn on AI features (see below).
      </p>
      <p>
        You can export your library at any time as JSON, CSV or Markdown, restore a JSON backup, and import posts from a file or
        from links you paste. Files you import are read in your browser. Nothing is sent anywhere.
      </p>
      <p>
        Your notes are left out of copies and exported files unless you include them. A full backup always has them. It also holds
        your saved searches, the links you marked as read and your X account number too, so think before you share one. It never holds your API key or license key.
        Removing the extension
        deletes its local data from your browser, so export a backup first if you want to keep it.
      </p>

      <h2 id="permissions">Permissions in plain words</h2>
      <p>
        These are all the permissions the extension asks your browser for, and what each one is used for. They&apos;re
        listed in the extension&apos;s manifest, and your browser shows them on twtdash&apos;s details page.
      </p>
      <PermissionsList locale="en" />

      <h2 id="website-access">What happens on x.com</h2>
      <p>
        The extension&apos;s content scripts run only on <code>x.com</code> and <code>twitter.com</code>. Once you have agreed,
        twtdash reads the answers X&apos;s own pages receive and picks out the posts in them, so it has the full post the moment
        you bookmark one. Up to 2,000 of these posts stay in the memory of the X tab and are gone when it closes. When a page of X loads, its answers, and the account number they belong to, wait unread in that tab for a
        moment (10 seconds at most) until twtdash knows whether you have agreed. If you have not, they are dropped.
      </p>
      <p>
        Only the posts you bookmark (or like, if you turn that on) are saved: when you press &ldquo;Sync bookmarks&rdquo; and
        twtdash scrolls through your bookmarks page, when you open that page yourself, or when you bookmark a post on X. Posts
        you only scroll past are never saved or sent anywhere. twtdash does not use the X API, and it does not need an X API
        key or a paid X plan.
      </p>

      <p>
        After each sync, twtdash keeps a short technical report in your browser (the last 20): version numbers, counts, times, X&apos;s
        language, and X&apos;s own names for its requests and fields. It is made to leave out post text, names, handles and account numbers.
        You can read all of it in Settings before you copy it, and twtdash never sends it anywhere.
      </p>

      <h2 id="media-from-x">Pictures and videos from X</h2>
      <p>
        twtdash saves the text of your posts, and only the links to their pictures, profile photos and videos. When you look
        at saved posts, your browser loads that media from X&apos;s own servers (addresses that end in <code>twimg.com</code>, such as <code>pbs.twimg.com</code> and{" "}
        <code>video.twimg.com</code>), much as it does when you open x.com. X can therefore see your IP address, the time and
        which image or video was requested. This happens with AI turned off too. The requests don&apos;t include your notes, tags, collections or searches. When you save or copy a picture, twtdash fetches the original from the same servers, without cookies. twtdash can&apos;t load pictures from any other company&apos;s server, even for posts you restore from a backup file that someone sent you.
      </p>

      <h2 id="versions">Store version and website version</h2>
      {storeLive("chrome") || storeLive("firefox") ? null : (
        <p>
          <strong>twtdash isn&apos;t in any browser store at the moment: if you install it now, you have the version from this website.</strong>{" "}
          The version made for browser stores is described here so that you can see the difference.
        </p>
      )}
      <p>Both versions keep your library in the same way, but they differ in what can leave your device.</p>
      <h3>Installed from a browser store</h3>
      <ul>
        <li>Your browser installs updates itself. This version doesn&apos;t ask our website for new versions.</li>
        <li>It has no AI features, so it sends no posts or questions to an AI service. Sorting happens on your device.</li>
      </ul>
      <h3>Downloaded from this website</h3>
      <ul>
        <li>
          Your browser can&apos;t update it, so once a day it asks this website for the latest version number. You can turn that
          off. <a href="#update-check">What that request shows</a>.
        </li>
        <li>
          It has optional AI features, off by default, that you can use with your own NVIDIA API key.{" "}
          <a href="#ai-features">What they send</a>.
        </li>
      </ul>
      <p>In both versions, pictures and videos load from X, and voice search, where your browser offers it, uses the browser&apos;s own speech service. In both versions, looking up the authors of papers sends their DOIs to Crossref and DataCite, only when you press the button for it.</p>

      <h2 id="ai-features">Optional AI features</h2>
      <p>
        Only the version from this website has AI features. They are <strong>opt-in</strong> and off by default. Each one sends
        only what it needs:
      </p>
      <ul>
        <li>
          <strong>Sorting</strong> (categories, auto-tags and one-line gists) sends the posts being sorted: post ID, text,
          author handle and display name, links and link titles, any quoted post, and a short description of attached media (for
          example &ldquo;2 images&rdquo;). It also sends the names, descriptions and keywords of your categories.
        </li>
        <li>
          <strong>Ask</strong> sends your question, up to three earlier questions and answers from that conversation, and up
          to 12 posts that match it: post ID, text, author, link titles, any quoted post, the name of the category each is in,
          and the date you saved it.
        </li>
        <li>
          <strong>Translation</strong> sends the text of the post you translate.
        </li>
      </ul>
      <p>
        <strong>You decide what sorting sends.</strong> If you already used AI sorting in version 1.2.2 or earlier, it goes on
        sorting all your posts as before. Otherwise, when you turn AI on and already have saved posts, twtdash asks before it
        sends any of them: sort them all, or only posts you add from then on. Archived posts and likes count too, and what has
        been sent can&apos;t be taken back. While AI sorting is on, posts you save are sent for sorting by themselves. Later you can start sorting yourself in Settings, which says how many posts go and to
        whom. Pressing Stop, turning AI off or removing your key ends sending at once. Firefox also asks for its own consent
        before posts and your key are sent, and you can withdraw it in Firefox&apos;s settings.
      </p>
      <p>
        <strong>Your private notes, your tags and the names of your collections are never added to what is sent.</strong> A
        question you type in Ask is sent as you wrote it.
      </p>
      <h3 id="ai-provider">Who receives it: NVIDIA, with your own key</h3>
      <p>
        The extension sends what is listed above <strong>directly from your browser to NVIDIA&apos;s API</strong>{" "}
        (<code>integrate.api.nvidia.com</code>), with your own API key. When you add the key, it is checked with one short test
        request that holds no posts. None of this passes through twtdash servers, and we never see your key or the content.
        Your key is stored only in the extension&apos;s local storage and is sent only to NVIDIA.
      </p>
      <h3>What NVIDIA may do with it</h3>
      <p>
        NVIDIA is a separate company, and your key is an agreement between you and NVIDIA. For free trial keys that is the{" "}
        <a href="https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf">
          NVIDIA API Trial Terms of Service
        </a>
        . In the version of September 19, 2025:
      </p>
      <ul>
        <li>NVIDIA may log and store what is sent, for security.</li>
        <li>NVIDIA may use it to improve its products, including AI models.</li>
        <li>A trial key is for limited testing and evaluation, not for production use.</li>
        <li>You may not send personal data unless the service expressly allows it. Posts carry other people&apos;s names and handles.</li>
      </ul>
      <p>
        We can&apos;t delete or take back anything NVIDIA has received. Read its current terms and its{" "}
        <a href="https://www.nvidia.com/en-us/about-nvidia/privacy-policy/">privacy policy</a> before you turn AI on. If they
        don&apos;t suit you, leave AI off: everything else in twtdash works without it.
      </p>

      <h2 id="ai-apps">Posts you copy or save for an AI app</h2>
      <p>
        This is in both versions and works without the AI features above. When you copy posts or save a file for an AI app, such as
        Claude or ChatGPT, twtdash makes it in your browser and sends nothing. What you then paste or upload goes to the company
        behind that app. Your notes, tags and collections are included only if you choose so when saving a file.
        The names of the posts&apos; categories are always included.
      </p>

      <h2 id="paper-authors">Looking up the authors of papers</h2>
      <p>
        This is in both versions. When you cite links from your Shelf, you can press &ldquo;Look up authors&rdquo;. Only then
        does twtdash send the DOIs of those papers (for a paper on arXiv, ACL Anthology or SSRN, the DOI made from its number there) from your browser
        directly to Crossref (<code>api.crossref.org</code>) and DataCite (<code>api.datacite.org</code>), two public
        registries of research papers. DOIs of arXiv papers go only to DataCite. Any other DOI goes to Crossref, and also to
        DataCite if Crossref doesn&apos;t know it.
      </p>
      <p>
        As with any web request, they also see your IP address, your browser&apos;s version and language, and that the request
        comes from this extension. twtdash sends no name, email address, account, cookies, posts, notes or anything else from
        your library.
      </p>
      <p>
        The answers (authors, title, year, and details such as the journal, publisher and pages) are kept in this browser so
        that the same paper is not asked for again. If no authors were found, twtdash may ask again after 30 days, but only
        when you press the button. The answers are not part of a backup, and &ldquo;Delete everything&rdquo; removes them.
        Crossref and DataCite handle these requests under their own privacy policies.
      </p>

      <h2 id="voice-search">Voice search</h2>
      <p>
        Voice search is optional and uses your browser&apos;s built-in speech recognition. Your browser asks for microphone
        access the first time you tap the mic. While you speak, the browser&apos;s speech service turns your voice into text;
        in Chrome and Edge that service is run by the browser maker (Google or Microsoft) under its own privacy terms, and it
        needs an internet connection. twtdash only receives the resulting text, uses it as your search, and doesn&apos;t
        store or send your audio.
      </p>

      <h2 id="address-bar">Search from the address bar</h2>
      <p>
        When you type <code>tw</code>, a space and some words in the address bar, twtdash searches your library inside your browser
        and gives matching posts to the browser to show as suggestions; nothing is sent to twtdash. What the browser itself does with
        text you type in its address bar depends on the browser and its settings.
      </p>

      <h2 id="update-check">Update check</h2>
      <p>
        This is only in the version from this website. Your browser can&apos;t update a copy you loaded yourself, so once a day,
        while the dashboard is open, the extension asks this website for the latest version number (<code>GET /api/version</code>)
        and tells you on Home and in Settings when a newer one is out. The request carries nothing from your library.
      </p>
      <p>
        Like any web request it reaches our hosting provider with your IP address. The provider may record standard technical
        details of requests, such as IP address, time, URL path and response status, for security and reliability.
      </p>
      <p>
        Your browser also adds the extension&apos;s ID to this request. If you installed twtdash
        from a zip, Chrome, Edge and similar browsers work that ID out from the location of the folder you loaded. The ID
        doesn&apos;t contain the folder&apos;s name, but it stays the same from day to day, so it could tell your copy from
        others. We don&apos;t read, store or use it. To stop these requests, turn off{" "}
        <strong>Check for updates once a day</strong> in Settings → About.
      </p>

      <h2 id="license-keys">License keys in older versions</h2>
      <p>
        twtdash is free: it has no paid plan, and since version 1.2.5 it neither asks for a license key nor sends one anywhere.
        A key you added before stays in this browser&apos;s storage, unused, until you press &ldquo;Delete everything&rdquo; and
        choose to remove your settings too, or remove the extension.
      </p>
      <p>Version 1.2.4 and earlier have a setting for a twtdash Pro license key. If you use one there:</p>
      <ul>
        <li>
          <strong>Checking the key.</strong> When you add the key, and about once a day after that, the extension (via the
          twtdash API) sends it, a device label (for example &ldquo;Chrome on macOS&rdquo;) and, after activation, the device
          instance ID to <a href="https://www.lemonsqueezy.com/">LemonSqueezy</a>, the company that checks these keys, which
          handles them under its own privacy policy. LemonSqueezy returns the status, plan, expiry date and the customer name and
          email address on the purchase. Our API passes these on and the extension stores them locally.
        </li>
        <li>
          <strong>What our API remembers.</strong> It doesn&apos;t keep or log the key itself, and it doesn&apos;t keep your name
          or your email address. It remembers the status, plan and expiry date of a valid license for up to six hours, and a
          refusal for about 30 seconds, under a one-way hash of the key and device ID. To stop people guessing keys, it also
          counts license checks for up to ten minutes, under a code made from your network address with a secret key that only
          our server has, never the address itself.
        </li>
        <li>
          <strong>AI through our API.</strong> If you use AI with the key, the things listed under{" "}
          <a href="#ai-features">Optional AI features</a> go to the twtdash API with your license key and device instance ID.
          Our API forwards the content to NVIDIA&apos;s API, without your license key, and returns the result. NVIDIA handles it
          under its own terms. We don&apos;t store or log your posts, questions or translations. We keep the result of a sorting
          request (categories, tags and gists) for up to <strong>ten minutes</strong>, so that a retry after a dropped
          connection gets the same answer, and counts of requests and posts for about a day, under a one-way hash of your
          license key, to enforce fair-use limits.
        </li>
      </ul>
      <p>To stop all of this, update twtdash or remove the key in its settings.</p>

      <h2 id="what-we-dont-do">What we don&apos;t do</h2>
      <ul>
        <li>We don&apos;t use analytics, telemetry, advertising, tracking pixels or fingerprinting — in the extension or on this website.</li>
        <li>We don&apos;t sell or rent your data, and we don&apos;t share it with data brokers or advertisers.</li>
        <li>We don&apos;t use your data to determine creditworthiness or for lending purposes.</li>
        <li>We don&apos;t use your data for any purpose unrelated to twtdash&apos;s features.</li>
        <li>We don&apos;t let people read your data. We never have access to your local library.</li>
      </ul>

      <h2 id="limited-use">Browser store rules</h2>
      <p>
        Browser stores set rules for how extensions handle data. The limits below apply to twtdash in every browser and in both
        versions.
      </p>
      <ul>
        <li>
          We use the data only to provide and improve twtdash&apos;s single purpose — saving the posts you bookmark or like on X
          in your own browser, and helping you sort, search and reread them.
        </li>
        <li>
          We transfer data only when a feature you use or have turned on needs it (DOIs to Crossref and DataCite when you look
          up authors, posts to NVIDIA for AI or, in version 1.2.4 and
          earlier, a license key to LemonSqueezy), to comply with applicable law, or to protect against malware, spam, phishing or other fraud or abuse.
        </li>
        <li>We do not use or transfer data for personalized advertising, and we do not sell it.</li>
        <li>
          We do not allow humans to read your data, except with your explicit consent (for example, content you send us in a
          support request), when necessary for security purposes or to comply with applicable law.
        </li>
      </ul>
      <p>
        <strong>Chrome Web Store:</strong> twtdash&apos;s use of information received through the extension adheres to the{" "}
        <a href="https://developer.chrome.com/docs/webstore/program-policies/policies">Chrome Web Store User Data Policy</a>,
        including the Limited Use requirements.
      </p>
      <p>
        <strong>Edge Add-ons:</strong> a version offered there also follows the{" "}
        <a href="https://learn.microsoft.com/en-us/legal/microsoft-edge/extensions/developer-policies">
          Microsoft Edge Add-ons developer policies
        </a>
        .
      </p>
      <p>
        <strong>Firefox Add-ons:</strong> a version offered there also follows{" "}
        <a href="https://extensionworkshop.com/documentation/publish/add-on-policies/">Mozilla&apos;s add-on policies</a>.
      </p>

      <h2 id="this-website">This website</h2>
      <p>
        {SITE_URL.replace(/^https?:\/\//, "")} does not use cookies, analytics or third-party trackers, and fonts are served
        from our own domain. Our hosting provider may record technical details of requests, as described under{" "}
        <a href="#update-check">Update check</a>. If you contact us, we use your message only to reply and keep a record of the
        conversation.{CONTACT.kind === "issues" ? " What you write on GitHub Issues is public and is also handled by GitHub under its own privacy policy." : null}
      </p>

      <h2 id="retention">Retention and deletion</h2>
      <p>
        Your library stays on your device until you delete it in twtdash or remove the extension. We don&apos;t hold a copy
        to delete. &ldquo;Delete everything&rdquo; in Settings → Data &amp; export removes your posts, notes, X handle, account
        number and what was looked up about papers; it keeps your settings and keys unless you choose to remove them too. What NVIDIA received is kept under{" "}
        <a href="#ai-provider">its own terms</a>, and what Crossref and DataCite received under theirs. If you use AI with a <a href="#license-keys">license key in an older version</a>, posts and
        questions are discarded once our API has answered, and sorting results within ten minutes. {CONTACT.kind === "issues"
          ? "Support happens on GitHub Issues: what you post there stays public until it is edited or deleted on GitHub."
          : "Support messages are kept for as long as needed to help you, then deleted."}
      </p>

      <h2 id="your-rights">Your rights</h2>
      <p>
        Depending on where you live (for example under the GDPR or CCPA), you may have the right to access, correct, delete
        or export personal data, and to object to or restrict its processing. Because your library is stored only on your
        device, you can exercise most of these rights directly in twtdash — export or delete anything at any time. For
        anything we hold about you, such as support messages, or LemonSqueezy holds about a license key, contact {mail} and we&apos;ll respond within 30
        days. You may also lodge a complaint with your local data-protection authority. If you&apos;re in India, see{" "}
        <a href="#dpdp">your rights under the DPDP Act</a> below.
      </p>

      <h2 id="dpdp">Your rights in India (DPDP Act, 2023)</h2>
      <p>
        If you&apos;re in India, the Digital Personal Data Protection Act, 2023 gives you these rights over personal data we
        process about you:
      </p>
      <ul>
        <li>
          <strong>Access:</strong> ask for a summary of the personal data we process about you, what we do with it, and who
          we&apos;ve shared it with.
        </li>
        <li>
          <strong>Correction and erasure:</strong> ask us to correct, complete or update it, or to delete it.
        </li>
        <li>
          <strong>Withdraw consent:</strong> stop optional processing at any time — for example, turn AI off in Settings →
          AI features or, in an older version, remove your license key. This doesn&apos;t undo what was done before you withdrew.
        </li>
        <li>
          <strong>Grievance redressal:</strong> complain to us about how we handle your data and get an answer.
        </li>
        <li>
          <strong>Nominate someone:</strong> name a person who can use these rights for you if you die or can&apos;t act
          yourself.
        </li>
      </ul>
      <h3>How to make a request</h3>
      <p>
        Most of your data never reaches us: it&apos;s on your device, and you can see, export or delete it yourself in
        twtdash (Settings → Data &amp; export). For anything we hold, such as support messages, or LemonSqueezy holds about a
        license key, write to {mail} and say what you&apos;d like us to do. We may ask you to confirm you&apos;re the
        person the data is about. We&apos;ll respond within
        30 days.{contactNote("en")}
      </p>
      <h3>Grievance contact</h3>
      {grievance ? (
        <p>
          Our grievance contact for privacy complaints is {grievance.name}, at{" "}
          <a href={`mailto:${grievance.email}`}>{grievance.email}</a>. If we don&apos;t resolve your complaint, you can take it
          to the Data Protection Board of India.
        </p>
      ) : (
        <p>
          Send complaints about how we handle your personal data to {mail}. If we don&apos;t resolve your complaint, you can
          take it to the Data Protection Board of India.
        </p>
      )}

      <h2 id="security">Security</h2>
      <p>
        All network requests twtdash makes use HTTPS: to x.com and X&apos;s media servers, to Crossref and DataCite if you look up authors and, in the version from this website,
        to this website for the update check, to NVIDIA if you turn AI on, and, if you use a license key in version 1.2.4 or earlier, to our API and LemonSqueezy.
      </p>
      <p>
        twtdash doesn&apos;t add encryption of its own to what it stores on your device: that covers your library, your X handle
        and account number, and any key you add. Keep your device and browser profile secure, as anyone with access to them can
        open your library.
      </p>

      <h2 id="children">Children</h2>
      <p>
        twtdash is not directed to children under 13 (or the minimum age required in your country), and we do not knowingly
        collect data from them.
      </p>

      <h2 id="changes">Changes to this policy</h2>
      <p>
        If we change how twtdash handles data, we&apos;ll update this page and its effective date, and describe material
        changes in the extension&apos;s release notes before they take effect. We will never start uploading your library
        without asking you first.
      </p>

      <h2 id="contact">Contact</h2>
      <p>
        Questions or requests about privacy: {mail}.{contactNote("en")} See also our <Link href="/terms">Terms of Service</Link>.
        A <a href="/hi/privacy" hrefLang="hi">plain-language summary in <span lang="hi">हिन्दी</span></a> is also available.
      </p>
      <p>
        <em>twtdash is not affiliated with or endorsed by X Corp.</em>
      </p>
    </LegalPage>
  );
}
