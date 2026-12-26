import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@twtdash/shared";
import { LegalPage } from "@/components/legal/legal-page";
import { PermissionsList } from "@/components/legal/permissions";
import { pageMetadata } from "@/lib/metadata";
import { CONTACT, contactNote, GRIEVANCE_OFFICER, LEGAL_EFFECTIVE_DATE, PUBLISHER_NAME, SITE_URL } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  description:
    "How twtdash handles your data: your library stays in your browser, the extension only runs on x.com and twitter.com, and AI features are strictly opt-in.",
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
          <strong>The extension runs only on x.com and twitter.com.</strong> On x.com, twtdash reads the posts X loads for
          you in memory; only the ones you bookmark (or like, if you turn that on) are saved, on your device.{" "}
          <a href="#permissions">Every permission in plain words</a>.
        </li>
        <li>
          <strong>No analytics, no ads, no tracking, no selling or sharing of your data.</strong>
        </li>
        <li>
          <strong>Pictures and videos load from X.</strong> When you look at saved posts, your browser fetches their media
          from X&apos;s servers, which shows X your IP address. <a href="#media-from-x">How that works</a>.
        </li>
        <li>
          <strong>Once a day twtdash checks for a new version</strong> on this website. You can turn that off.{" "}
          <a href="#update-check">What that request shows</a>.
        </li>
        <li>
          <strong>AI features are off by default.</strong> If you turn them on, the posts being worked on are sent to
          NVIDIA&apos;s API — directly from your browser with your own API key, or through the twtdash API if you use
          twtdash Pro. We don&apos;t store your posts or questions; sorting results are kept for up to ten minutes so a retry works.
          Your private notes, tags and collection names are never added to what is sent.
        </li>
        <li>
          <strong>Pro licenses are checked with LemonSqueezy</strong>, our payment provider.
        </li>
      </ul>

      <h2 id="who-we-are">Who we are</h2>
      <p>
        &ldquo;{BRAND.name}&rdquo;, &ldquo;we&rdquo; and &ldquo;us&rdquo; refer to{" "}
        {PUBLISHER_NAME ? <>{PUBLISHER_NAME}, the publisher of</> : "the makers of"} the twtdash browser extension and the
        twtdash Pro service at <a href={SITE_URL}>{SITE_URL.replace(/^https?:\/\//, "")}</a>. You can reach us about anything
        in this policy at {mail}.{contactNote("en")}
      </p>

      <h2 id="data-the-extension-handles">Data the extension handles</h2>
      <p>To do its job, the extension works with the following information:</p>
      <ul>
        <li>
          <strong>Bookmarked and liked posts you sync</strong> — post text, author name and handle, profile image links,
          media and link previews, links, post dates, engagement counts (such as likes and reposts), the names of any X Premium bookmark folders, and the ID number of the X account you saved each post with. Likes are only imported if you choose to import them.
        </li>
        <li>
          <strong>What you add in twtdash</strong> — categories (including custom categories and their keywords),
          collections, tags, private notes, and star, archive and read states.
        </li>
        <li>
          <strong>Settings</strong> — your preferences, and, if you provide them, your own NVIDIA API key and your
          twtdash Pro license key, together with the license details returned when it is activated (plan, status, expiry,
          and the name and email address on the purchase).
        </li>
      </ul>
      <p>
        twtdash does not collect your X password, does not ask you to sign in to anything, and does not read your
        browsing on any other website.
      </p>

      <h2 id="where-data-is-stored">Where your data is stored</h2>
      <p>
        All of the above is stored locally on your device, in your browser&apos;s IndexedDB and the extension&apos;s
        storage area (<code>chrome.storage</code> / <code>browser.storage</code>). twtdash has no user accounts and no
        server-side database of bookmarks, so we cannot see, access or recover your library. Categorization runs on your
        device unless you turn on AI features (see below).
      </p>
      <p>
        You can export your library at any time as JSON, CSV or Markdown, and import a JSON backup. Removing the extension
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
        The extension&apos;s content scripts run only on <code>x.com</code> and <code>twitter.com</code>. There, twtdash
        reads the posts that X&apos;s own pages load for you, in memory, so it has full details the moment you bookmark one.
        Only the posts you bookmark (or like, if you turn that on) are saved, on your device — for example when you click
        &ldquo;Sync bookmarks&rdquo; and twtdash scrolls through your bookmarks page, or when you bookmark a post and
        twtdash captures it in real time. Posts you only scroll past stay in memory while the X tab is open and are never
        saved or sent anywhere. twtdash does not use the X API, and it does not need an X API key or a paid X plan.
      </p>

      <h2 id="media-from-x">Pictures and videos from X</h2>
      <p>
        twtdash saves the text of your posts, and only the links to their pictures, profile photos and videos. When you look
        at saved posts, your browser loads that media from X&apos;s own servers (addresses that end in <code>twimg.com</code>, such as <code>pbs.twimg.com</code> and{" "}
        <code>video.twimg.com</code>), much as it does when you open x.com. X can therefore see your IP address, the time and
        which image or video was requested. This happens with AI turned off too. The requests don&apos;t include your notes, tags, collections or searches. twtdash can&apos;t load pictures from any other company&apos;s server, even for posts you restore from a backup file that someone sent you.
      </p>

      <h2 id="ai-features">Optional AI features</h2>
      <p>
        AI features are <strong>opt-in</strong> and off by default. Each one sends only what it needs:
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
        <strong>You decide what sorting sends.</strong> When you turn AI on and already have saved posts, twtdash asks before it
        sends any of them: sort them all, or only posts you add from then on. Archived posts and likes count too, and what has
        been sent can&apos;t be taken back. Later you can start sorting yourself in Settings, which says how many posts go and to
        whom. Pressing Stop, turning AI off or removing your key ends sending at once. Firefox also asks for your consent to send
        website content and your key, and you can withdraw it in Firefox&apos;s settings.
      </p>
      <p>
        <strong>Your private notes, your tags and the names of your collections are never added to what is sent.</strong> A
        question you type in Ask is sent as you wrote it. Who receives the rest depends on how you use AI:
      </p>
      <h3>Bring your own NVIDIA API key (free)</h3>
      <p>
        The extension sends what is listed above <strong>directly from your browser to NVIDIA&apos;s API</strong>{" "}
        (<code>integrate.api.nvidia.com</code>), authenticated with your own API key. These requests do not pass through
        twtdash servers, and we never see your key or the content. Your key is stored only in the extension&apos;s local
        storage and is sent only to NVIDIA. NVIDIA processes these requests under the NVIDIA API Trial Terms of Service you
        accepted when creating your key and under its privacy policy, available at{" "}
        <a href="https://www.nvidia.com/en-us/about-nvidia/privacy-policy/">nvidia.com/en-us/about-nvidia/privacy-policy</a>.
      </p>
      <h3>twtdash Pro (no API key needed)</h3>
      <p>
        The extension sends the same things over HTTPS to the twtdash API, together with your license key and device instance
        ID so we can confirm your subscription. The twtdash API forwards the content to NVIDIA&apos;s API to generate the
        result and returns it to your browser. <strong>We don&apos;t store your posts, questions or translations</strong>, and
        we do not log them or your license key. The only content we keep is the result of a sorting request (the categories, tags
        and gists it produced), for up to <strong>ten minutes</strong>, so that a retry after a dropped connection gets the same
        answer instead of running twice. To enforce fair-use limits we also keep request and post counts for about a day,
        under a one-way hash of your license key. NVIDIA processes the content as our service provider under the
        terms of our NVIDIA API account.
      </p>
      <p>
        Like most web services, our hosting provider may record standard technical request metadata — such as IP address,
        time, URL path and response status — for security and reliability. These logs never contain post contents.
      </p>

      <h2 id="voice-search">Voice search</h2>
      <p>
        Voice search is optional and uses your browser&apos;s built-in speech recognition. Your browser asks for microphone
        access the first time you tap the mic. While you speak, the browser&apos;s speech service turns your voice into text;
        in Chrome and Edge that service is run by the browser maker (Google or Microsoft) under its own privacy terms, and it
        needs an internet connection. twtdash only receives the resulting text, uses it as your search, and doesn&apos;t
        store or send your audio.
      </p>

      <h2 id="update-check">Update check</h2>
      <p>
        Until twtdash is in the browser stores, your browser can&apos;t update it for you. So once a day, while the dashboard
        is open, the extension asks this website for the latest version number (<code>GET /api/version</code>) and tells you in Settings when a newer one is out. The request carries nothing from your library. Like any web request it
        reaches our hosting provider with your IP address, as described above.
      </p>
      <p>
        Your browser also adds the extension&apos;s ID to this request, as it does to the ones for Pro. If you installed twtdash
        from a zip, Chrome, Edge and similar browsers work that ID out from the location of the folder you loaded. The ID
        doesn&apos;t contain the folder&apos;s name, but it stays the same from day to day, so it could tell your copy from
        others. We don&apos;t read, store or use it. To stop these requests, turn off{" "}
        <strong>Check for updates once a day</strong> in Settings → About.
      </p>

      <h2 id="licensing-and-payments">Licensing and payments</h2>
      <p>
        twtdash Pro is sold through{" "}
        <a href="https://www.lemonsqueezy.com/">LemonSqueezy</a>, which acts as the merchant of record and processes your
        payment and billing details under its own privacy policy. We never see your full card details.
      </p>
      <p>
        When you activate or check a license, the extension (via the twtdash API) sends your license key, a device label
        (for example &ldquo;Chrome on macOS&rdquo;) and, after activation, the device instance ID to LemonSqueezy&apos;s
        License API. LemonSqueezy returns the license status, plan, expiry date and the customer name and email address on the purchase, which our API passes on and the extension stores locally to show your plan. <strong>Our API doesn&apos;t
        keep the key itself, your name or your email address.</strong> To keep the service fast, it remembers the status, plan
        and expiry date of a valid license for up to six hours, and a refusal for about 30 seconds, under a one-way hash of the
        key and device ID. To stop people guessing keys, it also counts license checks for up to ten minutes. Those counts are
        stored under a code made from your network address with a secret key that only our server has, never the address itself.
      </p>

      <h2 id="what-we-dont-do">What we don&apos;t do</h2>
      <ul>
        <li>We don&apos;t use analytics, telemetry, advertising, tracking pixels or fingerprinting — in the extension or on this website.</li>
        <li>We don&apos;t sell, rent or share your data with data brokers, advertisers or anyone else.</li>
        <li>We don&apos;t use your data to determine creditworthiness or for lending purposes.</li>
        <li>We don&apos;t use your data for any purpose unrelated to twtdash&apos;s features.</li>
        <li>We don&apos;t let people read your data. We never have access to your local library.</li>
      </ul>

      <h2 id="limited-use">Chrome Web Store User Data Policy — Limited Use</h2>
      <p>
        twtdash&apos;s use of information received through the extension adheres to the{" "}
        <a href="https://developer.chrome.com/docs/webstore/program-policies/policies">Chrome Web Store User Data Policy</a>,
        including the Limited Use requirements. Specifically:
      </p>
      <ul>
        <li>
          We use the data only to provide and improve twtdash&apos;s single purpose — syncing, organizing and searching your
          X bookmarks — and features that are prominent in its user interface.
        </li>
        <li>
          We transfer data only when needed to provide a feature you have turned on (sending posts to NVIDIA for AI
          categorization, or your license key to LemonSqueezy for verification), to comply with applicable law, or to
          protect against malware, spam, phishing or other fraud or abuse.
        </li>
        <li>We do not use or transfer data for personalized advertising, and we do not sell it.</li>
        <li>
          We do not allow humans to read your data, except with your explicit consent (for example, content you send us in a
          support request), when necessary for security purposes or to comply with applicable law.
        </li>
      </ul>

      <h2 id="this-website">This website</h2>
      <p>
        {SITE_URL.replace(/^https?:\/\//, "")} does not use cookies, analytics or third-party trackers, and fonts are served
        from our own domain. If you contact us, we use your message only to reply and keep a record of the
        conversation.{CONTACT.kind === "issues" ? " What you write on GitHub Issues is public and is also handled by GitHub under its own privacy policy." : null}
      </p>

      <h2 id="retention">Retention and deletion</h2>
      <p>
        Your library stays on your device until you delete it in twtdash or remove the extension. We don&apos;t hold a copy
        to delete. Posts and questions handled by the twtdash API are discarded as soon as the response is returned;
        sorting results are deleted within ten minutes. Billing
        records are kept by LemonSqueezy as required for tax and accounting. {CONTACT.kind === "issues"
          ? "Support happens on GitHub Issues for now: what you post there stays public until it is edited or deleted on GitHub."
          : "Support messages are kept for as long as needed to help you, then deleted."}
      </p>

      <h2 id="your-rights">Your rights</h2>
      <p>
        Depending on where you live (for example under the GDPR or CCPA), you may have the right to access, correct, delete
        or export personal data, and to object to or restrict its processing. Because your library is stored only on your
        device, you can exercise most of these rights directly in twtdash — export or delete anything at any time. For
        anything we or LemonSqueezy hold about you, such as purchase records, contact {mail} and we&apos;ll respond within 30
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
          AI features, or remove your license key. This doesn&apos;t undo what was done before you withdrew.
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
        twtdash (Settings → Data &amp; export). For anything we or our payment provider hold, such as purchase records or
        support messages, write to {mail} and say what you&apos;d like us to do. We may ask you to confirm you&apos;re the
        person the data is about, for example by writing from the email address on your purchase. We&apos;ll respond within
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
        All network requests twtdash makes use HTTPS: to x.com and X&apos;s media servers, to this website for the daily update check and the twtdash API, to NVIDIA if you turn AI on, and from our API to LemonSqueezy for Pro licenses.
        Your API key and license key stay in your browser&apos;s extension storage. Keep your device and browser profile
        secure, as anyone with access to them can access your local library.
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
