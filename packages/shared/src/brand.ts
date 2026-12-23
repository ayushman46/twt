export const BRAND = {
  name: 'twtdash',
  tagline: 'Your X bookmarks, finally organized.',
  description:
    'twtdash syncs every post you have bookmarked on X, sorts it into smart categories automatically, and gives you a fast, beautiful library to search, tag and rediscover it — stored privately in your browser.',
  /** Free Vercel subdomain — swap in a custom domain if you ever buy one. */
  website: 'https://twtdash.vercel.app',
  /** Free support channel: GitHub Issues on the public repo. */
  supportUrl: 'https://github.com/ayushman46/twt/issues',
  supportLabel: 'GitHub Issues',
  repoUrl: 'https://github.com/ayushman46/twt',
  colors: {
    accent: '#8B6DFF',
    ink: '#08080C',
    paper: '#F6F6F9',
  },
} as const;

export const PRICING = {
  currency: 'USD',
  pro: { monthly: 5, yearly: 48 },
  /** Pro in Indian rupees, shown to visitors from India. */
  inr: { monthly: 99, yearly: 799 },
} as const;

export type PriceCurrency = 'inr' | 'usd';

/** Pro prices by display currency (ISO code for Intl.NumberFormat). */
export const PRO_PRICES: Record<PriceCurrency, { monthly: number; yearly: number; code: 'INR' | 'USD' }> = {
  inr: { ...PRICING.inr, code: 'INR' },
  usd: { ...PRICING.pro, code: 'USD' },
};

/**
 * Latest released extension version, checked by the extension once a day
 * (users install the zip by hand, so there is no store auto-update).
 * GET → { version, released, notes, downloads: { chrome, firefox } }, CORS open.
 */
export const VERSION_URL = `${BRAND.website}/api/version`;

/** Step-by-step update instructions on the website. */
export const UPDATE_HELP_URL = `${BRAND.website}/install#update`;
