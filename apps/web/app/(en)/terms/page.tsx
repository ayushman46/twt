import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/legal-page";
import { pageMetadata } from "@/lib/metadata";
import { CONTACT, contactNote, LEGAL_EFFECTIVE_DATE, SECURITY_URL } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Service",
  description:
    "The terms for using twtdash, the free browser extension for X bookmarks: your library is yours, X's own terms still apply to your account, and what we can't guarantee.",
  path: "/terms",
});

/** "at name@example.com", or "on GitHub Issues". */
const mail = <>{CONTACT.kind === "email" ? "at" : "on"} <a href={CONTACT.href}>{CONTACT.label}</a></>;

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      effectiveDate={LEGAL_EFFECTIVE_DATE}
      intro={
        <p>
          These terms cover your use of the twtdash browser extension, website and API. By installing twtdash, you agree to
          them. They&apos;re short — please read them.
        </p>
      }
    >
      <h2 id="the-service">1. The service</h2>
      <p>
        twtdash is a browser extension that syncs the posts you have bookmarked (and, optionally, liked) on X, organizes
        them into categories, and lets you search and manage them in a local dashboard. twtdash is free.
        There is no paid plan, subscription or purchase. Optional AI features work with your own NVIDIA API key.
      </p>
      <p>
        We grant you a personal, non-exclusive, non-transferable, revocable license to use twtdash for your own purposes,
        subject to these terms. twtdash also contains open-source software and fonts that stay under their own licenses:{" "}
        <a href="/THIRD_PARTY_LICENSES.txt">third-party licenses</a>.
      </p>

      <h2 id="x">2. X and other third parties</h2>
      <p>
        <strong>twtdash is not affiliated with or endorsed by X Corp.</strong> &ldquo;X&rdquo; and related marks belong to
        their owners. twtdash works with the X account you are already signed in to in your browser and only reads data
        that X shows you. You are responsible for your use of X and for complying with X&apos;s terms. Because X can change
        its website at any time, some features may stop working until we release an update.
      </p>
      <p>
        Optional AI features rely on NVIDIA&apos;s API. License keys in older versions are checked by LemonSqueezy. Pictures and videos in
        your saved posts load from X&apos;s servers. If you look up the authors of papers, the answers come from Crossref and DataCite; check them before you cite. Your use of those services is also subject to their terms. See our{" "}
        <Link href="/privacy">Privacy Policy</Link> for what is shared with them and when.
      </p>

      <h2 id="your-data">3. Your data</h2>
      <p>
        Your library belongs to you and is stored locally in your browser. We don&apos;t have a copy, so you are responsible
        for keeping backups: use Full backup in Settings. CSV and Markdown files don&apos;t hold everything. If you use your own NVIDIA API key, you are
        responsible for that key and for complying with NVIDIA&apos;s terms for it.
      </p>

      <h2 id="license-keys">4. License keys in older versions</h2>
      <p>
        Nothing in twtdash is for sale, and since version 1.2.5 it doesn&apos;t use license keys. Version 1.2.4 and earlier have a
        setting for a twtdash Pro license key, made to run AI through our API instead of with your own key. If you use one there:
      </p>
      <ul>
        <li>The key is for you. You may use it on your own devices, but you may not share, resell or publish it.</li>
        <li>
          AI through our API is subject to fair-use limits (currently up to 30 requests per minute and 3,000 posts per day per
          license).
        </li>
        <li>We may suspend or revoke a license that is used in breach of these terms.</li>
      </ul>

      <h2 id="acceptable-use">5. Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>use twtdash to break the law or infringe anyone else&apos;s rights;</li>
        <li>
          use twtdash to collect other people&apos;s data at scale, or for anything other than organizing your own
          bookmarks and likes;
        </li>
        <li>
          access the twtdash API other than through the extension or as we
          document;
        </li>
        <li>
          attempt to bypass rate limits or license checks, overload or disrupt our services, or probe them for
          vulnerabilities without our permission (good-faith security reports are welcome: <a href={SECURITY_URL}>how to report one</a>, and please don&apos;t post
          the details in public);
        </li>
        <li>send content through our API that violates NVIDIA&apos;s terms of use for its API.</li>
      </ul>

      <h2 id="ai-output">6. AI output</h2>
      <p>
        AI-generated categories, tags and gists can be wrong or incomplete. They are suggestions to help you organize your
        library, not advice — review anything that matters to you.
      </p>

      <h2 id="disclaimers">7. Disclaimers</h2>
      <p>
        twtdash is provided <strong>&ldquo;as is&rdquo; and &ldquo;as available&rdquo;</strong>, without warranties of any
        kind, whether express or implied, including merchantability, fitness for a particular purpose and
        non-infringement. We don&apos;t guarantee that twtdash will be uninterrupted or error-free, that it will keep
        working with X, or that data stored in your browser can&apos;t be lost.
      </p>

      <h2 id="liability">8. Limitation of liability</h2>
      <p>
        To the fullest extent permitted by law, we are not liable for any indirect, incidental, special, consequential or
        punitive damages, or for any loss of data, profits or goodwill, arising from your use of twtdash. Our total
        liability for any claim relating to twtdash is limited to the amount you paid us in the 12 months before the
        claim (or US$20 if you haven&apos;t paid anything). Some jurisdictions don&apos;t allow these limitations, so
        they may not apply to you; nothing in these terms limits rights you have under consumer-protection law.
      </p>

      <h2 id="termination">9. Ending these terms</h2>
      <p>
        You can stop using twtdash at any time by removing the extension. We may discontinue twtdash. Your locally stored library stays usable and exportable regardless.
      </p>

      <h2 id="changes">10. Changes to these terms</h2>
      <p>
        We may update these terms from time to time. We&apos;ll post the new version here with a new effective date, and
        for material changes we&apos;ll give notice before they take effect. Continuing to use twtdash after that means you
        accept the updated terms.
      </p>

      <h2 id="contact">11. Contact</h2>
      <p>Questions about these terms? Write to us {mail}.{contactNote("en")}</p>
    </LegalPage>
  );
}
