/**
 * Built-in category taxonomy.
 *
 * `terms` are comma-separated phrases grouped by weight (3 = strong signal,
 * 1 = weak hint). A trailing `*` makes a term a prefix match ("fundrais*"
 * matches "fundraising"). Matching is case-insensitive and respects word
 * boundaries, so "ai" does not match "said". A space or hyphen between two
 * words of 3+ letters is optional ("stock market" also matches "#stockmarket").
 *
 * `hinglish` holds romanized Hindi (and other Indian-language) words written
 * in Latin script; `indic` holds Indian-script words. Indic terms always match
 * as prefixes (suffixes attach to the word: मैच → मैचों). A word written in
 * Devanagari also matches Bengali, Gurmukhi, Gujarati, Oriya, Telugu and
 * Kannada text that spells it the same way (क्रिकेट = ক্রিকেট = ક્રિકેટ = క్రికెట్),
 * so shared loanwords go in Devanagari. A word written in any other script
 * matches that script only: Kannada ತಂಡ (team) must not match Telugu తండ్రి (father).
 *
 * `ignore` holds phrases that use one of the category's words in another
 * sense ("शेयर करें", please share); the words in them do not count.
 * `acronyms` are strong signals only in capitals ("SIP", not "a sip of tea").
 *
 * `domains` boost a category when a post links to that site: 3 points, or the
 * weight after a colon ("ndtv.com:2" for sites that cover many topics, so the
 * link card's text decides).
 */
export interface CategoryDefinition {
  id: string;
  name: string;
  emoji: string;
  color: string;
  description: string;
  terms: Partial<Record<1 | 2 | 3, string>>;
  hinglish?: Partial<Record<1 | 2 | 3, string>>;
  indic?: Partial<Record<1 | 2 | 3, string>>;
  ignore?: string;
  acronyms?: string[];
  domains?: string[];
}

export const FALLBACK_CATEGORY_ID = 'other';

export const DEFAULT_CATEGORIES: CategoryDefinition[] = [
  {
    id: 'ai',
    name: 'AI & ML',
    emoji: '🤖',
    color: '#8B5CF6',
    description: 'Artificial intelligence, LLMs, machine learning research, AI products, prompting and agents.',
    terms: {
      3: 'llm, llms, chatgpt, openai, anthropic, claude, gemini, mistral, llama, deepseek, qwen, machine learning, deep learning, neural net*, fine-tun*, finetun*, rlhf, diffusion model*, stable diffusion, midjourney, hugging face, huggingface, ai agent*, agentic, prompt engineering, embeddings, vector database*, multimodal, pretraining, pre-training, artificial intelligence, genai, generative ai, langchain, llamaindex, ollama, agi, superintelligence, mcp server*, model context protocol, pytorch, tensorflow, reinforcement learning, computer vision, context window, reasoning model*, chain of thought, hallucinat*, ai safety, vibe cod*, open weights, open-weight*, gpt-*, gpt*, claude code, cursor ai, copilot, sora, perplexity, grok, transformer model*, inference, chatbot*, ai model*, ai-generated, ai generated, image generation, text-to-image, deepfake*, sarvam ai, krutrim, bhashini, indiaai, language model*, language models, ai assistant*, ai startup*, voice model*, speech recognition, speech-to-text, text to speech, neural, open-source model*, small model*, large language, system prompt*, prompts, token limit, ai agent, ai video, ai art, ai slop, ai image*, turing test, machine translation, next word, next-word, transcription model, gpu cluster*, model weights, eval set, evals',
      2: 'ai, ml, nlp, rag, xai, nvidia, gpu*, cuda, jax, evals, benchmark*, alignment, prompt*, agents, tokens, parameters, transformer, transformers, deepmind, ai-powered, ai tools, the model, predict*, fine-tuned, fine tune, voice clone*',
      1: 'model, models, weights, training, dataset*, automation',
    },
    hinglish: {
      3: 'chatgpt se, ai se, gemini se, ai tool',
    },
    indic: {
      3: 'आर्टिफिशियल इंटेलिजेंस, कृत्रिम बुद्धि, कृत्रिम बुद्धिमत्ता, चैटजीपीटी, चैटबॉट, मशीन लर्निंग, डीपफेक, जेनरेटिव एआई, एआई एजेंट, ai एजेंट, செயற்கை நுண்ணறிவு, சாட்ஜிபிடி, కృత్రిమ మేధ, ನಿರ್ಮಿತ ಬುದ್ಧಿಮತ್ತೆ, കൃത്രിമ ബുദ്ധി, നിർമിത ബുദ്ധി, ചാറ്റ്ജിപിടി, एआई से, ai से, एआई मॉडल, एआई टूल, चैट जीपीटी, डीप फेक, এআই, কৃত্রিম বুদ্ধিমত্তা, চ্যাটজিপিটি, ஏஐ, செயற்கை நுண்ணறிவ, ఏఐ, చాట్‌జీపీటీ, కృత్రిమ మేధస్సు',
      2: 'एआई, जेमिनी, प्रॉम्प्ट',
    },
    domains: ['openai.com', 'anthropic.com', 'claude.ai', 'chatgpt.com', 'huggingface.co', 'deepmind.google', 'ai.google.dev', 'mistral.ai', 'perplexity.ai', 'replicate.com', 'together.ai', 'x.ai', 'paperswithcode.com', 'ollama.com', 'analyticsindiamag.com', 'sarvam.ai', 'indiaai.gov.in'],
  },
  {
    id: 'dev',
    name: 'Programming',
    emoji: '💻',
    color: '#3B82F6',
    description: 'Software engineering, code, languages, frameworks, devtools, infrastructure and open source.',
    terms: {
      3: 'javascript, typescript, python, rust, rustlang, golang, kotlin, c++, react, reactjs, next.js, nextjs, vue, vuejs, svelte, angular, node.js, nodejs, deno, npm, github, gitlab, docker, kubernetes, k8s, devops, serverless, postgres*, mysql, sqlite, mongodb, redis, backend, frontend, full-stack, fullstack, web dev*, webdev, software engineer*, software development, programming, programmer*, coding, codebase, repository, pull request, compiler*, data structure*, leetcode, system design, microservice*, graphql, rest api, vscode, vs code, neovim, linux, shell script*, regex, tailwind*, wasm, webassembly, refactor*, unit test*, ci/cd, supabase, firebase, stack overflow, stackoverflow, open source, open-source, swe, sql, api, apis, sdk, cli, competitive programming, codeforces, codechef, hackerrank, geeksforgeeks, django, flask, fastapi, spring boot, flutter, react native, dsa, stack trace*, failing test*, flaky test*, build server*, build failed, post-mortem*, postmortem*, outage, went down, null pointer, memory leak*, race condition*, segfault, code review*, merge conflict*, tech debt, technical debt, rollback, prod db, production database, nightly job, cron job*, cron, message queue, load balancer*, cache invalidation, caching, webhook*, localhost, dockerfile, monorepo, type error*, typescript error, legacy code, console.log, dark deploy, refactoring, junior dev*, senior dev*, web app, css grid, flexbox, http, tcp, dns',
      2: 'git, java, swift, bun, aws, database*, developer*, devs, repo, algorithm*, terminal, bash, vim, css, html, debug*, deploy*, vercel, cloudflare, runtime, engineers, engineering, code, gfg, sde, server*, servers, crashed, query, queries, test suite, endpoint*, script to, coder*, software',
      1: 'bug*, commit*, ide, framework*, library, syntax, latency, scalab*, cursor, stack, test, failing, service, production, table, tables, rows, loop, script, scripts, release, build, tests, index, function*, logs, queue, batches, staging',
    },
    hinglish: {
      3: 'code likha, bug fix, production me, deploy kiya, code phat, coding seekh',
      2: 'server down, bug, code, client ne',
    },
    indic: {
      3: 'कोडिंग, प्रोग्रामिंग, प्रोग्रामर, जावास्क्रिप्ट, पायथन, डेवलपर, கோடிங், நிரலாக்க, புரோகிராமிங், പ്രോഗ്രാമിങ്, കോഡിങ്',
      2: 'सॉफ्टवेयर, ऐप डेवलपमेंट, वेब डेवलपमेंट, कोड लाइव, सर्वर, बग, टेस्ट फिर रिलीज, কোড, সার্ভার, কোডিং, குறியீடு, சர்வர், కోడ్, కోడింగ్, ప్రోగ్రామింగ్, సర్వర్',
      1: 'कोड',
    },
    domains: ['github.com', 'gitlab.com', 'stackoverflow.com', 'dev.to', 'npmjs.com', 'vercel.com', 'developer.mozilla.org', 'docs.python.org', 'crates.io', 'pypi.org', 'hashnode.dev', 'go.dev', 'nextjs.org', 'react.dev', 'geeksforgeeks.org', 'leetcode.com', 'codeforces.com', 'codechef.com', 'hackerrank.com', 'hackerearth.com', 'takeuforward.org'],
  },
  {
    id: 'design',
    name: 'Design & UI',
    emoji: '🎨',
    color: '#EC4899',
    description: 'Product, UI and UX design, typography, visual inspiration, motion, illustration and branding.',
    terms: {
      3: 'figma, ui design, ux design, ui/ux, ux, user interface, user experience, typography, typeface, color palette, colour palette, illustration*, icon set, branding, brand identity, visual identity, design system*, dribbble, behance, framer, webflow, motion design, micro-interaction*, microinteraction*, mockup*, wireframe*, whitespace, designer*, three.js, threejs, webgl, kerning, spline, lottie, moodboard, landing page design, graphic design*, spacing, colour scheme*, color scheme*, lettering, signage, hand-painted, sign paint*, infographic*, poster design, book cover*, packaging design, packaging, logo design, redesign*, line height, letterform*, sans serif, serif, visual hierarchy, negative space, colour contrast, industrial design, interior design, architecture photo, furniture design',
      2: 'ui, font*, gradient*, icons, logo*, animation*, aesthetic*, design, designs, landing page*, svg, shader*, blender, inspiration, layout*, interface, typeset, cover art, illustrated, packaging*',
      1: 'prototype*, portfolio, css, 3d, poster*, grid, pixel*, dark mode, component*, visual*, beautiful, colour, colours, color, colors, timetable, sketch*',
    },
    indic: {
      3: 'यूएक्स, टाइपोग्राफी, फिग्मा, ग्राफिक डिजाइन, डिजाइनर, வடிவமைப்பு, पोस्टर डिजाइन, रंगसंगति, লোগো, ডিজাইন, டிசைன், லோகோ, డిజైన్, లోగో',
      2: 'डिजाइन, फॉन्ट, लोगो, यूआई, डिज़ाइन',
    },
    domains: ['figma.com', 'dribbble.com', 'behance.net', 'framer.com', 'webflow.com', 'awwwards.com', 'mobbin.com', 'fonts.google.com', 'godly.website', 'land-book.com', 'spline.design', 'rive.app', 'coolors.co'],
  },
  {
    id: 'startups',
    name: 'Startups & Business',
    emoji: '🚀',
    color: '#F97316',
    description: 'Founders, fundraising, SaaS, strategy, building and scaling companies, indie hacking.',
    terms: {
      3: 'startup*, founder*, co-founder*, cofounder*, y combinator, ycombinator, yc, fundrais*, venture capital, seed round, pre-seed, series a, series b, series c, saas, b2b, b2c, mrr, arr, product-market fit, pmf, indie hacker*, indiehacker*, indie maker*, solopreneur*, build in public, buildinpublic, product hunt, producthunt, unit economics, go-to-market, pitch deck, term sheet, cap table, entrepreneur*, paul graham, monetiz*, bootstrapp*, churn, funding round, unicorn*, soonicorn*, shark tank, d2c, quick commerce, q-commerce, angel invest*, burn rate, edtech, fintech, healthtech, agritech, small business*, family business, bootstrapped, first customer*, first hire*, paying customer*, months of runway, weeks of cash, acquisition offer, acquired by, business model*, lifetime value, supply chain, franchise, gross margin*, margins, yearly sales, annual revenue, crore revenue, outside funding, investor meeting, shut down the company, food delivery company, msme*, wholesale, manufactur*',
      2: 'vc, vcs, investors, valuation, revenue, acquisition, acquired, ceo, business, customers, pricing, moat, equity, side project*, side hustle*, mvp, stripe, gtm, profitab*, funding, raised, raises, runway, esop*, customer, startup idea, investor*, team of, ownership, retail, sales team, wholesale*, enterprise, valued at, turnover',
      1: 'profit*, launch*, exit, company, companies, competitor*, scale, users, ship, shipped, market, zepto, blinkit, swiggy, zomato, flipkart, meesho, nykaa, razorpay, ola, oyo, brand, cash, partner*, deal, deals, business*, quarter, sold, pitch, shop, factory, sell, selling, orders, owner*, profit',
    },
    hinglish: {
      3: 'apna business, business shuru, company shuru, hamari company, apni company, chhota business, dukaan kholi',
      2: 'dhanda, dhandha, vyapar, vyapaar, dukaan, dukan, udyog, karobar, garage, investor',
      1: 'company, client',
    },
    indic: {
      3: 'स्टार्टअप, फंडिंग, फाउंडर, संस्थापक, उद्यमी, उद्यमिता, यूनिकॉर्न, शार्क टैंक, स्टार्टप, ஸ்டார்ட்அப், தொழில்முனைவோர், நிறுவனர், സ്റ്റാർട്ടപ്പ്, സംരംഭക, স্টার্টআপ, స్టార్టప్, कारोबार शुरू, व्यवसाय सुरू, अपना ब्रांड, उद्योजक, लघु उद्योग, स्वरोजगार, ব্যবসা, উদ্যোক্তা, வணிக, தொழில் தொடங்க, முதலீட்டாளர், వ్యాపార, వ్యవస్థాపక, పారిశ్రామికవేత్త',
      2: 'बिजनेस, व्यवसाय, वैल्यूएशन, कारोबार, रेवेन्यू, दुकान, उद्योग, दूध का, निवेशकों से, ব্যবসায়ী, தொழில், కంపెనీ',
      1: 'कंपनी, व्यापार, ग्राहक',
    },
    domains: ['ycombinator.com', 'producthunt.com:2', 'indiehackers.com', 'techcrunch.com:1.5', 'paulgraham.com', 'a16z.com', 'crunchbase.com', 'stratechery.com', 'lennysnewsletter.com', 'inc42.com', 'yourstory.com', 'entrackr.com', 'the-ken.com:2', 'vccircle.com', 'tracxn.com', 'startupindia.gov.in'],
  },
  {
    id: 'marketing',
    name: 'Marketing & Growth',
    emoji: '📣',
    color: '#EAB308',
    description: 'Growth, distribution, SEO, copywriting, content creation, audience building and sales.',
    terms: {
      3: 'marketing, marketer*, growth hack*, seo, copywriting, copywriter*, virality, go viral, content creator*, content creation, creator economy, advertising, paid ads, facebook ads, google ads, meta ads, funnel*, conversion rate*, cold email*, lead gen*, personal brand*, storytelling, ugc, influencer*, affiliate*, email list, open rate*, positioning, brand deal*, youtube channel, instagram reels, reply rate*, cold dm*, signup page, signups, sign-ups, best performing ad, ad spend, ad campaign*, landing page copy, a/b test*, click-through, ctr, roas, cac, word of mouth, call to action, reels strategy, content strategy, content calendar, posting every day, cold dms, cold outreach, demos, linkedin post*, social media manager, product photo*, customer testimonial*, organic reach, organic traffic, search traffic, brand voice, tagline*, slogan*, billboard*',
      2: 'newsletter*, audience, followers, engagement, viral, headline*, ads, cta, distribution, outreach, sales, impressions, hooks, brand, reels, subscriber*, youtuber*, campaign*, ad, signup, clicks, audience*',
      1: 'hook, conversion, landing page, leads, tiktok, algorithm, growth, retention, messaging, content, instagram, collab*, d2c, onboarding, kirana, whatsapp marketing, whatsapp-first, repeat customer*, traffic, views, reach, copy, posting, replies',
    },
    hinglish: {
      3: 'reel pe, views aaye, followers badh, content banao, followers kaise, brand deal',
      2: 'reel, reels, views, followers, offer, order nahi',
    },
    indic: {
      3: 'मार्केटिंग, कॉपीराइटिंग, विज्ञापन, इन्फ्लुएंसर, कंटेंट क्रिएटर, एसईओ, மார்க்கெட்டிங், விளம்பர, മാർക്കറ്റിങ്, പരസ്യ, रील बना, व्यूज, जाहिरात, कंटेंट बना, ফলোয়ার, বিজ্ঞাপন, মার্কেটিং, ரீல்ஸ், ஃபாலோயர், ప్రకటన, మార్కెటింగ్, ఫాలోవర్, రీల్స్',
      2: 'फॉलोअर्स, सब्सक्राइबर, సబ్‌స్క్రైబర్, सेल्स, रील्स, ब्रांड',
    },
    domains: ['beehiiv.com', 'convertkit.com', 'kit.com', 'hubspot.com', 'semrush.com', 'ahrefs.com', 'mailchimp.com', 'afaqs.com', 'exchange4media.com'],
  },
  {
    id: 'finance',
    name: 'Finance & Investing',
    emoji: '📈',
    color: '#22C55E',
    description: 'Markets, stocks, investing, personal finance, tax, banking and payments, economics and macro.',
    terms: {
      3: 'stock market, share market, investing, s&p 500, s&p, nasdaq, dow jones, earnings, inflation, recession, interest rate*, the fed, federal reserve, fomc, dividend*, etf*, index fund*, compound interest, net worth, personal finance, hedge fund*, private equity, real estate, mortgage*, gdp, economy, economist*, bull market, bear market, warren buffett, berkshire, balance sheet, cash flow, 401k, roth ira, financial freedom, $tsla, $aapl, $nvda, $spy, $qqq, $msft, $amzn, $meta, $goog, sensex, nifty50, nifty 50, bank nifty, banknifty, mutual fund*, step-up sip, elss, ppf, fixed deposit*, demat, zerodha, groww, upstox, smallcase, rbi, repo rate, sebi, gst, income tax, itr, tds, tax regime, 80c, upi, npci, cibil, credit score, credit card*, home loan*, fii*, dii*, f&o, intraday, options trading, multibagger*, gold price*, gold rate, sovereign gold bond*, union budget, bse, nse, listing gains, gmp, cagr, xirr, expense ratio, flexi cap, flexicap, small cap*, smallcap*, mid cap*, midcap*, large cap*, largecap*, nav, swp, emi*, carry trade, forex, monthly sip, start sip, start a sip, started a sip, sip amount, sip returns, sip calculator, sip investment*, mutual fund sip, step up sip, sip date, student debt, student loan*, emergency fund, bond yield*, index investing, term insurance, health insurance, insurance plan*, insurance policy, tax saving*, tax return*, capital gains, credit limit, minimum due, interest rates, central bank, stock price*, share price*, large-cap*, asset allocation, nominee, market cap',
      2: 'stock*, invest*, treasury, bonds, wealth, money, trading, trader*, economic*, macro, tariff*, portfolio, valuation, nifty, ipo*, drhp, loan*, banking, nps, epf, salary account, savings account, currency, currencies, rupee, insurance, pension*, savings, salary slip, inheritance, premium*, bank balance, lender*, borrower*, retirement',
      1: 'investor*, yield*, options, rich, budget*, tax*, price*, market*, bank*, gold, inr, yen, sip, sips, spend, spending, wage*, crore, lakh, rs, funds, fund, units, afford, expense*, stocks, retire*, returns, debt',
    },
    hinglish: {
      3: 'nivesh*, share bazaar*, share bazar*, mutual fund me, byaj dar, sone ka bhav, fd todna, bima',
      2: 'paisa, paise, pesa, bachat, byaj, karz, karza, kamai, munafa, ghata, udhaar, udhar, kharcha, fd, rd, penalty, nivesh, kist, tankhwah bachao',
      1: 'bank, lakh, crore, hazaar, hazar',
    },
    indic: {
      3: 'शेयर बाजार, शेयर मार्केट, स्टॉक मार्केट, निफ्टी, सेंसेक्स, एसआईपी, म्यूचुअल फंड, निवेश, आयकर, इनकम टैक्स, जीएसटी, आरबीआई, रिजर्व बैंक, रेपो रेट, ब्याज दर, महंगाई, अर्थव्यवस्था, सेबी, आईपीओ, डीमैट, एफडी, पीपीएफ, ट्रेडिंग, शेअर बाजार, गुंतवणूक, अर्थसंकल्प, શેરબજાર, શેર બજાર, રોકાણ, শেয়ার বাজার, বিনিয়োগ, সেনসেক্স, பங்குச் சந்தை, பங்குச்சந்தை, முதலீடு, மியூச்சுவல் ஃபண்ட், வருமான வரி, స్టాక్ మార్కెట్, షేర్ మార్కెట్, పెట్టుబడి, ಷೇರು ಮಾರುಕಟ್ಟೆ, ಹೂಡಿಕೆ, ഓഹരി, നിക്ഷേപ, ਸ਼ੇਅਰ ਬਾਜ਼ਾਰ, शेयर का भाव, शेयर की कीमत, शेयर का दाम, शेयर भाव, शेयरों, शेयर गिर, शेयर चढ, सोने का भाव, सोने की कीमत, सोने के दाम, चांदी का भाव, बीमा, पेंशन, पॉलिसी, ब्याज दरें, क्रेडिट कार्ड, सुकन्या समृद्धि, फिक्स्ड डिपॉजिट, मुद्रास्फीति, महागाई, विमा, सोन्याचा भाव, बचत खाता, সোনার দাম, মিউচুয়াল ফান্ড, আয়কর, মূল্যস্ফীতি, বিমা, ஓய்வூதிய, காப்பீடு, தங்கம் விலை, பணவீக்க, வட்டி விகித, பங்குகள், சேமிப்பு, మ్యూచువల్ ఫండ్, బంగారం ధర, బీమా, పొదుపు, వడ్డీ రేటు, ద్రవ్యోల్బణ, ఆదాయపు పన్ను',
      2: 'शेयर, शेअर, टैक्स, बजट, लोन, ईएमआई, ब्याज, बचत, पैसा, पैसे, रुपये, रुपया, कर्ज, पोर्टफोलियो, பங்கு, सोना, निवेशक, मुनाफा, घाटा, किस्त, नफा, तोटा, व्याज, টাকা জমা, সঞ্চয়, সুদ, বিনিয়োগকারী, ঋণ, வட்டி, கடன், சேமி, வரி, లాభ, నష్ట, అప్పు, వడ్డీ',
      1: 'बाजार, बैंक, तेजी, मंदी, बजार, करोड, लाख, खाते, টাকা, வங்கி, ரூபாய், పన్ను, బ్యాంక్, खर्च, ఖర్చు, రూపాయ',
    },
    domains: ['bloomberg.com', 'cnbc.com', 'marketwatch.com', 'finance.yahoo.com', 'seekingalpha.com', 'investopedia.com', 'tradingview.com', 'morningstar.com', 'koyfin.com', 'moneycontrol.com', 'ft.com:2', 'economictimes.indiatimes.com:2', 'livemint.com:2', 'business-standard.com:2', 'financialexpress.com:2', 'businesstoday.in:2', 'zeebiz.com:2', 'cnbctv18.com', 'zerodha.com', 'groww.in', 'upstox.com', 'valueresearchonline.com', 'tickertape.in', 'screener.in', 'smallcase.com', 'nseindia.com', 'bseindia.com', 'rbi.org.in', 'sebi.gov.in', 'npci.org.in', 'incometax.gov.in', 'cleartax.in', 'paisabazaar.com', 'etmoney.com', 'trendlyne.com', 'finshots.in'],
    // "शेयर करें" is "please share", "sip of" is a drink.
    ignore: 'शेयर करें, शेयर करे, शेयर करो, शेयर करना, शेयर करने, शेयर करता, शेयर करते, शेयर करती, शेयर करके, शेयर करूं, शेयर कर, शेयर किया, शेयर किए, शेयर किये, शेयर की है, शेयर की हैं, शेयर की थी, शेयर कीजिए, शेयर कीजिये, शेयर जरूर, शेयर अवश्य, शेयर हो रहा, शेयर हो रही, शेयर बटन, शेअर करा, शेअर करू, शेअर करत, शेअर करतो, शेअर करते, शेअर करून, शेअर कर, शेअर केला, शेअर केली, शेअर केले, शेअर नक्की, sip of, sips of, a sip, little sip',
    acronyms: ['SIP'],
  },
  {
    id: 'crypto',
    name: 'Crypto & Web3',
    emoji: '🪙',
    color: '#F59E0B',
    description: 'Bitcoin, Ethereum, DeFi, tokens, blockchains, onchain culture and prediction markets.',
    terms: {
      3: 'bitcoin, btc, $btc, ethereum, $eth, crypto*, solana, $sol, defi, nft*, web3, blockchain*, on-chain, onchain, altcoin*, memecoin*, airdrop*, stablecoin*, usdc, usdt, tether, binance, coinbase, smart contract*, satoshi, halving, hodl, degen*, uniswap, metamask, staking, rollup*, mev, polymarket, layer 2, dao, wazirx, coindcx, coinswitch, mudrex, dogecoin, shiba inu, gas fee*, hardware wallet*, cold wallet*, crypto wallet*, not your keys, seed phrase, spot etf*, etf flows, your coins, exchange hack, private key*, 30% tax on',
      2: 'eth, dex, mining, l2, zk, polygon, token*, base chain, vda, coins',
      1: 'pump, chain, chains, protocol, wallet*, coin',
    },
    indic: {
      3: 'क्रिप्टो, बिटकॉइन, ब्लॉकचेन, एथेरियम, கிரிப்டோ, பிட்காயின், ക്രിപ്റ്റോ, ബിറ്റ്കോയിൻ, क्रिप्टोकरेंसी, বিটকয়েন, ক্রিপ্টো, క్రిప్టో, బిట్‌కాయిన్',
    },
    domains: ['coinbase.com', 'binance.com', 'etherscan.io', 'solscan.io', 'coingecko.com', 'coinmarketcap.com', 'opensea.io', 'polymarket.com', 'dexscreener.com', 'pump.fun', 'basescan.org', 'coindesk.com', 'cointelegraph.com', 'theblock.co', 'decrypt.co', 'wazirx.com', 'coindcx.com', 'coinswitch.co', 'mudrex.com'],
  },
  {
    id: 'productivity',
    name: 'Productivity & Mindset',
    emoji: '⚡',
    color: '#14B8A6',
    description: 'Habits, focus, self-improvement, life advice, mental models and tools for thought.',
    terms: {
      3: 'productivity, productive, habit*, deep work, discipline, mindset, procrastinat*, time management, morning routine, journaling, self-improvement, self improvement, personal growth, life advice, life lessons, mental model*, stoic*, goal setting, second brain, note-taking, note taking, pomodoro, burnout, decision making, overthink*, gratitude, atomic habits, wisdom, digital detox, screen time, to-do list*, todo list*, first task, stopped checking, inbox zero, time block*, time-block*, focus mode, single-task*, multitask*, comfort zone, one habit, saying no, say no, better habits, screen-free, five minutes a day, before noon, do the hard thing, self discipline, bullet journal, digital minimal*, self-doubt, inner peace',
      2: 'routine*, focus, motivation, goals, consistency, notion, obsidian, happiness, naval, principles, todo, to-do, distraction*, self-discipline, notifications, planner, willpower, regret*, finish what, priorit*',
      1: 'journal, meditat*, calendar, success, successful, life, advice, clarity, relationships, parenting, lessons, habit, phone, calm, patience, mistakes, decision*, attention, courage, kindness, comparison, task, tasks',
    },
    hinglish: {
      3: 'aadat*, aadatein, phone mat dekho, subah uthte, subah jaldi, log kya kahenge, time waste, aadat daalo, khud pe bharosa, khud par bharosa, focus karo',
      2: 'mehnat, lakshya, safalta, lesson, himmat, sabar, sabr, aadat, phone band',
      1: 'zindagi, khud, roz, life, subah, roz subah, waqt barbad',
    },
    indic: {
      3: 'उत्पादकता, आदत, आदतें, अनुशासन, समय प्रबंधन, आत्म-सुधार, सवय, शिस्त, பழக்க, ஒழுக்க, ശീല, అలవాటు, दो मिनट का नियम, समय का सदुपयोग, सुबह जल्दी, टालमटोल, आत्मविश्वास, धैर्य, सकारात्मक, आळस, আত্মবিশ্বাস, অভ্যাস, শৃঙ্খলা, মনোযোগ, பொமொடோரோ, தன்னம்பிக்கை, விடாமுயற்சி, நேர மேலாண்மை, క్రమశిక్షణ, ఆత్మవిశ్వాస, ఏకాగ్రత, సమయ పాలన, पोमोडोरो',
      2: 'प्रेरणा, मोटिवेशन, लक्ष्य, फोकस, मेहनत, दिनचर्या, सातत्य, உழைப்பு, कैलेंडर, नियम, एकाग्र, संकल्प, टाल, फोन बंद, লক্ষ্য, কাজ শুরু, இலக்கு, கவனம், లక్ష్య, అభ్యాస',
      1: 'सफलता, जिंदगी, जीवन, कामयाबी',
    },
    domains: ['notion.so', 'obsidian.md', 'todoist.com', 'fs.blog', 'jamesclear.com', 'nav.al'],
    ignore: 'health and happiness, peace and happiness, happiness and prosperity',
  },
  {
    id: 'career',
    name: 'Career & Jobs',
    emoji: '💼',
    color: '#6366F1',
    description: 'Hiring, job hunting, interviews, salaries, placements, government jobs, career advice, management and remote work.',
    terms: {
      3: "we're hiring, we are hiring, job search, job hunt*, resume*, résumé, cover letter, salary, salaries, compensation, career*, internship*, recruiter*, recruiting, layoff*, laid off, remote work, remote job*, work from home, wfh, performance review, faang, offer letter, senior engineer, new grad, quit my job, workplace, coworker*, 9-5, 9 to 5, placement*, ctc, lpa, appraisal*, notice period, naukri, job offer*, off-campus, on-campus, fresher*, sarkari naukri, govt job*, government job*, recruitment, vacancy, vacancies, work-life balance, resign*, joining date, hr round, mnc*, yoe, got the offer, got an offer, interview*, new job, first job, job opening*, job market, job interview*, job application*, job description*, got the job, dream job, job security, pay range, pay raise, pay cut, asked for a raise, a raise, two weeks notice, quit my, last working day, exit interview, campus drive*, campus recruitment, gig worker*, unemployed, unemployment, promoted to, counter offer, side gig*, walk-in, hiring manager*, joining as, probation",
      2: 'hiring, referral*, intern, linkedin, leadership, networking, mentor*, hike, increment, hr, in-hand, employees, employee, colleague*, employer*, candidate*, applicant*, promoted, workplace, workload, coworkers',
      1: 'cv, promotion, manager*, management, big tech, negotiat*, junior, boss, corporate, team, tcs, infosys, wipro, cognizant, accenture, job*, office, posts, posting, meeting*, work, shift, shifts, pay, staff',
    },
    hinglish: {
      3: 'naukri*, naukriyan, bharti nikli, police bharti, promotion mila, resume bhejo, job chahiye, job chhod, naukri chhod',
      2: 'sarkari, bharti, promotion, istifa, tankhwah, tankhwa, salary, opening, interview diya, manager ne',
      1: 'chhutti, kaam',
    },
    indic: {
      3: 'नौकरी, नौकरियां, वैकेंसी, रिक्ति, सरकारी नौकरी, वेतन, सैलरी, तनख्वाह, तनखाह, इंटरव्यू, प्लेसमेंट, करियर, कैरियर, रोजगार, छंटनी, लेऑफ, अप्रेजल, रिज्यूमे, नोकरी, पगार, চাকরি, ਤਨਖਾਹ, சம்பள, நேர்காணல், வேலைவாய்ப்பு, பணிநீக்க, ఉద్యోగం, ఉద్యోగాలు, జీతం, ಸಂಬಳ, ಉದ್ಯೋಗಾವಕಾಶ, ಅಪ್ರೈಸಲ್, नोटिस पीरियड, ജോലി, ശമ്പള, പിരിച്ചുവിട, भर्ती परीक्षा, सीधी भर्ती, पुलिस भर्ती, सेना भर्ती, रेलवे भर्ती, शिक्षक भर्ती, भर्ती निकली, भर्ती प्रक्रिया, भर्ती अभियान, पदों पर भर्ती, पदों के लिए, आवेदन की आखिरी, आवेदन की अंतिम, इस्तीफा, राजीनामा, वेतन वृद्धि, पदोन्नति, जागांसाठी, पोलीस भरती, मेगा भरती, नौकरभरती, ওয়াক ইন, নিয়োগ, বেতন, পদে নিয়োগ, কর্মখালি, ইন্টারভিউ, পদত্যাগ, காலிப்பணியிட, பணியிடங்கள், வேலை வாய்ப்பு, பதவி உயர்வு, ஊதிய, ராஜினாமா, ఉద్యోగ, ఇంటర్వ్యూ, రాజీనామా, నియామక, ఖాళీలు, పదోన్నతి, ప్రమోషన్',
      2: 'जॉब, एचआर, इंक्रीमेंट, नियुक्ति, कर्मचारी, बेरोजगारी, வேலை, ಉದ್ಯೋಗ, भर्ती, भरती, आवेदन, पदों, अधिसूचना, अर्ज, আবেদন, শূন্যপদ, বিজ্ঞপ্তি, விண்ணப்ப, దరఖాస్తు, నోటిఫికేషన్, ఆఫీస్',
      1: 'ऑफिस, बॉस, मैनेजर, पैकेज, कंपनी',
    },
    domains: ['linkedin.com', 'indeed.com', 'glassdoor.com', 'levels.fyi', 'wellfound.com', 'greenhouse.io', 'lever.co', 'workatastartup.com', 'ashbyhq.com', 'naukri.com', 'unstop.com', 'internshala.com', 'foundit.in', 'instahyre.com', 'ambitionbox.com', 'cutshort.io', 'apna.co', 'sarkariresult.com', 'freejobalert.com'],
  },
  {
    id: 'science',
    name: 'Science & Tech',
    emoji: '🔬',
    color: '#06B6D4',
    description: 'Research, physics, biology, space, climate, energy, hardware, robotics and emerging tech.',
    terms: {
      3: 'scientist*, scientific, study finds, new study, physics, quantum, biology, chemistry, neuroscience, genetic*, dna, crispr, nasa, spacex, starship, telescope, jwst, galaxy, astronom*, climate change, semiconductor*, tsmc, robotics, humanoid*, peer-review*, mathematic*, theorem, fusion energy, nuclear power, electric vehicle*, isro, chandrayaan*, gaganyaan, mangalyaan, aditya-l1, aditya l1, pslv, gslv, lvm3, spacecraft, astronaut*, lunar, moon mission, space mission*, launch vehicle, satellite*, black hole*, exoplanet*, relativity, species, fossil*, dinosaur*, volcano*, ocean floor, deep sea, rover, lunar surface, solar power, wind power, wind farm*, power grid, nuclear reactor*, particle*, photon*, electron*, atom, atoms, molecule*, protein folding, enzyme*, evolutionary, ecosystem*, biodiversity, coral, glacier*, ice sheet, asteroid*, comet*, meteor*, eclipse, milky way, big bang, gravitational, microscope, iss, laboratory, researchers found, in the experiment, the experiment, whale*, octopus, 3d printing, lithium, hydrogen, carbon capture, global warming, emissions, meteor shower',
      2: 'researchers, science, rocket*, mars, universe, climate, nuclear, fusion, robot*, phd, math, equation*, battery, batteries, chips, energy, orbit*, drdo, iisc, space station, renewable*, biogas, bio-cng, experiment*, study found, planet*, energy storage, electricity, species of, wildlife, discovery, discovered, orbit, engineers built, solar, birds, bees, virus, bacteria',
      1: 'research, study, brain, evolution, space, moon, carbon, solar, chip, drone*, ev, tesla, experiment*, journal, professor, paper, launch, mission, recorded, earth, forest*, animal*, ocean, temperature*, insects, cells',
    },
    hinglish: {
      3: 'iss, telescope, grahan, chand par, vigyan, vaigyanik, antariksh',
      2: 'satellite, rocket',
      1: 'aasman, chand, suraj, taare',
    },
    indic: {
      3: 'इसरो, चंद्रयान, गगनयान, मंगलयान, आदित्य-l1, अंतरिक्ष, उपग्रह, वैज्ञानिक, विज्ञान, रॉकेट, नासा, जलवायु परिवर्तन, भौतिकी, रसायन, शास्त्रज्ञ, अंतराळ, মহাকাশ, இஸ்ரோ, சந்திரயான், விண்வெளி, செயற்கைக்கோள், விஞ்ஞானி, அறிவியல், ராக்கெட், ఇస్రో, ചന്ദ്രയാൻ, ബഹിരാകാശ, ഐഎസ്ആർഒ, ਪੁਲਾੜ, प्रजाति, ग्रहण, उल्का, दूरबीन, जीवाश्म, ब्रह्मांड, गुरुत्वाकर्षण, जलवायु, सौर ऊर्जा, संशोधक, বিজ্ঞানী, গবেষণা, প্রজাতি, চাঁদ, সৌর, গ্রহাণু, ஆராய்ச்சி, விஞ்ஞானிகள், நிலவு, சூரிய சக்தி, கோள், கிரகண, శాస్త్రవేత్త, చంద్రుడి, అంతరిక్ష, పరిశోధ, ఉపగ్రహ, గ్రహణ, సౌర, రాకెట్',
      2: 'शोध, अनुसंधान, प्रक्षेपण, चंद्रमा, चांद, रिसर्च, ऊर्जा, ਊਰਜਾ, खोजी, प्रयोग, ग्रह, আবিষ্কার, খোঁজ পেলেন, কণা, கண்டுபிடி, உயிரின, కనుగొన',
      1: 'मिशन, सूर्य, सूरज, लॉन्च, धरती, पृथ्वी, கடல், खोज, భూమి',
    },
    domains: ['nature.com', 'science.org', 'arxiv.org:1.5', 'nasa.gov', 'phys.org', 'quantamagazine.org', 'newscientist.com', 'sciencedaily.com', 'biorxiv.org', 'ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'spacex.com', 'scientificamerican.com', 'isro.gov.in', 'downtoearth.org.in'],
  },
  {
    id: 'health',
    name: 'Health & Fitness',
    emoji: '💪',
    color: '#EF4444',
    description: 'Fitness, training, yoga, nutrition, sleep, longevity, mental health and medical topics.',
    terms: {
      3: 'fitness, workout*, gym, strength training, lifting, muscle*, cardio, marathon, zone 2, vo2 max, nutrition, protein, calorie*, fasting, keto, supplement*, creatine, vitamin*, longevity, blood pressure, cholesterol, insulin, glucose, metabolic, mental health, breathwork, microbiome, testosterone, weight loss, fat loss, body fat, ozempic, glp-1, yoga, hydration, huberman, ayurved*, pranayam*, surya namaskar, diabetes, diabetic, thyroid, pcos, pcod, whey, home remed*, gut health, bmi, belly fat, push-ups, pushups, squats, deadlift*, bench press, dengue, malaria, back pain, knee pain, joint pain, heart rate, resting heart, blood test*, blood sugar, physical therapy, vaccine*, vaccination, antibiotic*, surgery, migraine*, menopause, asthma, arthritis, iron deficiency, vitamin d, cold plunge, sauna, pilates, half marathon, 5k, 10k, panic attack*, therapist*, adhd, autism, screen before bed, stretching, posture, blood donation',
      2: 'health, healthy, exercise, sleep, diet*, carbs, anxiety, depression, meditation, cancer, dopamine, running, immunity, hospital*, aiims, detox, asana*, physio*, injury, injuries, symptom*, patients, nurse*, clinic*, medicine*, medication, fever, headache*, tiredness, runner*, run club, warm up, reps, swimming',
      1: 'sugar, aging, therapy, stress, doctor*, disease*, heart, gut, steps, body, walk, walking, knee, knees, hips, tested, recovery, breathing, pain, weight, tired, patient, sets of',
    },
    hinglish: {
      3: 'sehat, vyayam, motapa, sugar control, blood pressure, pet dard, kamar dard, sir dard, ghutne ka dard, vajan kam, wajan kam, pet ki charbi, doctor ne bola',
      2: 'neend, wajan, vajan, beemari, bimari, dawai, nuskha, nuskhe, charbi, dard, bukhar, ilaj, ilaaj, walk shuru, kasrat, ghante ki neend',
      1: 'sir dard, walk',
    },
    indic: {
      3: 'स्वास्थ्य, सेहत, योगा, योगासन, योगाभ्यास, योग दिवस, व्यायाम, कसरत, जिम, डाइट, प्रोटीन, मोटापा, आयुर्वेद, प्राणायाम, डायबिटीज, मधुमेह, बीमार, कैंसर, मानसिक स्वास्थ्य, फिटनेस, कैलोरी, ब्लड प्रेशर, कोलेस्ट्रॉल, वर्कआउट, ਵਰਕਆਊਟ, ਜਿੰਮ, आरोग्य, கொலஸ்ட்ரால், പ്രമേഹ, ஆரோக்கிய, உடற்பயிற்சி, யோகா, நீரிழிவு, ஜிம், ഡയറ്റ്, अस्पताल में भर्ती, हॉस्पिटल में भर्ती, एडमिट कराया, रुग्णालयात दाखल, जोडों का दर्द, जोडों के दर्द, पीठ दर्द, कमर दर्द, सिर दर्द, पाठदुखी, सूर्यनमस्कार, सूर्य नमस्कार, डेंगू, मलेरिया, बुखार, टीका, टीकाकरण, प्लेटलेट्स, विटामिन, रक्तचाप, रक्तदान, हीमोग्लोबिन, मासिक धर्म, अवसाद, आहार, মানসিক স্বাস্থ্য, ব্যায়াম, ডায়াবেটিস, রক্তচাপ, স্বাস্থ্য, ডেঙ্গু, ঔষধ, জ্বর, சர்க்கரை நோய், சர்க்கரை அளவு, இரத்த அழுத்த, முதுகு வலி, மூட்டு வலி, காய்ச்சல், மன அழுத்த, உடல் எடை, உடல்நல, நடைப்பயிற்சி, ఆరోగ్య, వ్యాయామ, మధుమేహ, రక్తపోటు, బరువు తగ్గ, జ్వర, యోగా, గుండెపోటు, మానసిక',
      2: 'वजन, नींद, डॉक्टर, अस्पताल, इलाज, दवा, पाचन, इम्युनिटी, शुगर, தூக்கம், மருத்துவ, உணவு முறை, मालिश, कमजोरी, रोग, रोगी, मरीज, चिकित्स, बीपी, कसरती, झोप, रुग्ण, डोकेदुखी, ঘুম, ওষুধ, হাঁটা, ডাক্তার, হাসপাতাল, প্রেশার, ওজন, ব্যথা, மருந்து, நோய், பயிற்சி, నడక, నిద్ర, డాక్టర్, ఆసుపత్రి, మందు, షుగర్, బరువు, నొప్పి',
      1: 'हृदय, दिल, तनाव, पानी, धूप, टहल, पैदल, चलने, जांच, शरीर, पचन, শরীর, உடல், శరీర, భోజన, வலி, உணவுக்கு, நடந்தால், दर्द, पोट',
    },
    domains: ['examine.com', 'healthline.com', 'mayoclinic.org', 'hubermanlab.com', 'peterattiamd.com', 'practo.com', '1mg.com', 'pharmeasy.in', 'healthifyme.com', 'cult.fit', 'apollo247.com', 'netmeds.com', 'ayush.gov.in'],
    ignore: 'health and happiness, good health, health and prosperity, health and wealth, healthy and happy',
  },
  {
    id: 'learning',
    name: 'Learning & Resources',
    emoji: '📚',
    color: '#A855F7',
    description: 'Books, courses, tutorials, guides, exam preparation (UPSC, JEE, NEET…), deep-dive threads and reference material.',
    terms: {
      3: 'reading list, must-read, must read, books, free course*, tutorial*, step-by-step, step by step, cheat sheet*, cheatsheet*, curriculum, syllabus, textbook*, lecture*, masterclass, ultimate guide, bookmark this, save this, worth reading, handbook, crash course, deep dive, explained, beginner*, roadmap*, playbook*, upsc, prelims, jee, jee main*, jee advanced, neet, neet ug, neet pg, cbse, icse, board exam*, ncert*, mock test*, pyq*, previous year paper*, aspirant*, current affairs, answer writing, nptel, swayam, unacademy, physicswallah, gate exam*, cat exam*, ssc cgl, mpsc, tnpsc, uppsc, bpsc, wbcs, gpsc, kpsc, appsc, tspsc, competitive exam*, entrance exam*, general knowledge, olympiad*, cat mock*, varc, dilr, gmat, gre, ielts, toefl, jlpt, anki, spaced repetition, language learning, booklist*, state pcs, upsc prelims, answer sheet*, notes for, study plan, study material*, revision plan, sample paper*, question bank*, ncerts, mock tests, test series, polity, modern history, optional subject, books i read, books this year, reading challenge, chapters, homework, scholarship*, thesis, learn sql, interactive lessons, explainer, flash cards, phd application*',
      2: 'book, course*, guide, learn, learning, how to, resources, essay*, podcast*, workshop*, exam*, mains, coaching, revision, studying, students, student, ias, gk, cutoff*, cut-off*, topper*, lesson*, percentile, iim, iims, flashcard*, 📚, exam, exams, chapter, revise, revised, revising, exercises, probability, algebra, calculus, grammar, vocabulary, history book, subject, subjects, classroom, teach, teaches, taught, worksheet*, beginner, primer, learned',
      1: 'thread, 🧵, mba, read this, summary of, notes on, blog post, documentary, mit, stanford, harvard, university, study, framework, notes, college, school, teacher*, read, reading, history, attempt, lesson, understand, topic*',
    },
    hinglish: {
      3: 'padhai*, padhaai*, kitab*, pariksha, ncert, answer likhna, test series, class 10, padhai, syllabus, upsc, kitaab, kitaabein, pcs, mock test',
      2: 'padhna, padho, padhte, taiyari, taiyaari, sahitya, coaching, attempt, maths, padh, padha, exam, notes bana, board, teacher, revision',
      1: 'class, kitab, subject',
    },
    indic: {
      3: 'यूपीएससी, पढाई, पढ़ाई, परीक्ष, किताब, पुस्तक, कोर्स, सिलेबस, पाठ्यक्रम, नीट, जेईई, सीबीएसई, एनसीईआरटी, मॉक टेस्ट, प्रीलिम्स, प्रिलिम्स, करंट अफेयर्स, प्रतियोगी परीक्षा, स्पर्धा परीक्षा, एमपीएससी, यूपीपीएससी, बीपीएससी, शिक्षा, ट्यूटोरियल, পড়াশোনা, ਪ੍ਰੀਖਿਆ, ਪੜ੍ਹਾਈ, தேர்வு, புத்தக, பாடத்திட்ட, டிஎன்பிஎஸ்சி, யுபிஎஸ்சி, பரீட்சை, பாடம், प्रश्नपत्र, प्रश्न पत्र, समयरेखा, प्रश्नसंच, अभ्यासक्रम, अभ्यास करताना, मुख्य परीक्षा, लिखित परीक्षा, पुस्तकें, पुस्तकं, वर्तमानपत्र, प्रेमचंद, স্কলারশিপ, পরীক্ষার প্রস্তুতি, প্রশ্নপত্র, পুরোনো প্রশ্ন, সিলেবাস, মক টেস্ট, বই, குரூப், வினாத்தாள், பள்ளிப் புத்தக, மாதிரித் தேர்வு, தேர்வுக்கு, పుస్తక, పరీక్ష, ప్రిపరేషన్, సిలబస్, గ్రూప్, మాక్ టెస్ట్, చదువు, పాఠ్య, కోర్సు',
      2: 'तैयारी, तयारी, कोचिंग, छात्र, विद्यार्थी, नोट्स, आईएएस, टॉपर, साहित्य, পরীক্ষা, படிப்பு, ಓದು, व्याकरण, प्रश्न, पढना, पढने, पढनी, पढकर, वाचन, वाचा, রিভিশন, প্রশ্ন, প্রস্তুতি, পড়া, வகுப்பு, மாணவ, படிக்க, చదివ, విద్యార్థ, తరగతి',
      1: 'सीख, स्कूल, कॉलेज, यूनिवर्सिटी, शिक्षक, टीचर, अभ्यास, इतिहास, पाठ',
    },
    domains: ['coursera.org', 'udemy.com', 'edx.org', 'khanacademy.org', 'goodreads.com', 'wikipedia.org:1.5', 'en.wikipedia.org:1.5', 'youtube.com:1.5', 'youtu.be:1.5', 'medium.com:1.5', 'substack.com:1.5', 'nptel.ac.in', 'swayam.gov.in', 'byjus.com', 'unacademy.com', 'pw.live', 'vedantu.com', 'ncert.nic.in', 'cbse.gov.in', 'testbook.com', 'adda247.com', 'drishtiias.com', 'visionias.in', 'insightsonindia.com', 'careers360.com', 'shiksha.com'],
  },
  {
    id: 'tools',
    name: 'Tools & Apps',
    emoji: '🛠️',
    color: '#64748B',
    description: 'Useful apps, websites, extensions, templates, automations and new product launches.',
    terms: {
      3: 'chrome extension*, free tool*, useful tools, tools that, websites that, alternative to, open source alternative, just launched, now available, mac app, ios app, android app, raycast, arc browser, notion template*, figma plugin*, vs code extension*, productivity tools, tech stack, my stack, zapier, n8n, make.com, no-code, nocode, low-code, ai tools, tools, there is a website, this website, this app, menu bar, browser extension*, free app*, app that, small app, handy app, this extension, keyboard shortcut*, spreadsheet template*, google sheet*, excel, open-source app, self-host*, password manager*, pdf editor, screen recorder, free alternative, tiny app, this tool, a tool that, game changer tool, ad blocker',
      2: 'tool, apps, plugin*, template*, alternatives, introducing, workflow*, automation, automate, extension, play store, app store, extensions, shortcut*, app, spreadsheet*, transcript*, website, no signup, no login, converts, plugin',
      1: 'launched, try it, link in, macos, macbook, iphone, setup, saas, beta, waitlist, free, laptop, install, live, tracks, browser, voice typing, download, offline',
    },
    hinglish: {
      3: 'ye app, yeh app, chrome extension, ye website, yeh website, app try, free app, ye tool, yeh tool',
      2: 'app, website, extension, download karo, storage full, free hai',
    },
    indic: {
      3: 'टूल, ऐप्स, एक्सटेंशन, செயலி, यह ऐप, इस ऐप, ये ऐप, हे ॲप, हे अॅप, हे अ‍ॅप, ऍप, मोफत ॲप, क्रोम एक्सटेंशन, অ্যাপ, ভয়েস টাইপিং, এক্সটেনশন, இந்த ஆப், செயலியை, ఈ యాప్, యాప్, ఎక్స్‌టెన్షన్',
      2: 'ऐप, एप, वेबसाइट, प्ले स्टोर, ആപ്പ്, ॲप, अॅप, बिना इंटरनेट, डाउनलोड, मुफ्त, ওয়েবসাইট, டவுன்லோட், வலைத்தளம், వెబ్‌సైట్, డౌన్‌లోడ్',
    },
    domains: ['producthunt.com', 'chromewebstore.google.com', 'chrome.google.com', 'apps.apple.com', 'play.google.com', 'raycast.com', 'alternativeto.net', 'gumroad.com', 'tally.so'],
  },
  {
    id: 'news',
    name: 'News & Politics',
    emoji: '📰',
    color: '#78716C',
    description: 'Current events, politics, elections, policy, law, geopolitics and world affairs.',
    terms: {
      3: 'breaking news, breaking, just in, reportedly, election*, voting, trump, biden, harris, congress, senate, senator*, parliament, prime minister, democrat*, republican*, gop, politic*, ukraine, russia, israel, gaza, iran, supreme court, legislation, protest*, immigration, white house, european union, nato, sanction*, scandal, geopolitic*, lok sabha, rajya sabha, vidhan sabha, pm modi, bjp, nda, india alliance, tmc, dmk, aiadmk, shiv sena, samajwadi, chief minister, election commission, evm*, assembly election*, manifesto, high court, ordinance, mla*, paper leak, cyclone*, earthquake, stampede, ceasefire, rahul gandhi, red alert, orange alert, evacuat*, city council, town council, municipal*, municipality, collector*, chief justice, bail, arrested, arrest, demolition, curfew, wildfire*, hurricane*, tornado*, landslide*, death toll, cold wave, heat wave, heatwave, power cut*, by-election*, bypoll*, coalition, petition, tribunal, foreign minister, home minister, finance minister, press conference, spokesperson, ministers, war crime*, airstrike*, refugee*, hostage*, diplomat*, embassy, visa ban, train derail*, derailment, schools closed, water supply, local body',
      2: 'vote*, president*, minister, government, policy, war, military, lawsuit*, regulation*, china, liberal*, conservative*, modi, govt, opposition, verdict, cabinet, ministry, governor, pakistan, army, flood*, riot*, accident, pib, heavy rain*, imd, council, voted, authorities, mayor, governor*, bill passed, judge, judges, injured, witness*, district*, rescue*, sources say, constitution*, ruling, minister*, protesters',
      1: 'reports, according to, court, law, ban, border, eu, investigation, police, killed, crisis, officials, scheme, yojana, bill, state, monsoon, closed, shut, bridge, reply, statement, inquiry, missing, river, dead, strike, parties, storm, residents, collapse*',
    },
    hinglish: {
      3: 'sarkar, sarkaar, chunav, mantri, rajneeti, rajniti, andolan, pradhan mantri, parshad, vidhayak, sansad, jaanch ke aadesh, highway par, takkar, police ne, prashasan, giraftar, hadsa, baadh, bijli gul',
      2: 'neta*, kanoon, adalat, dharna, ghayal, vote, jaanch, nagar nigam, aandolan, faisla, court ne',
      1: 'ward, sadak, paani nahi aaya',
    },
    indic: {
      3: 'राजनीति, चुनाव, निर्वाचन, लोकसभा, राज्यसभा, विधानसभा, संसद, सरकार, प्रधानमंत्र, मुख्यमंत्र, मंत्री, भाजपा, कांग्रेस, विपक्ष, मतदान, वोट, सुप्रीम कोर्ट, हाईकोर्ट, हाई कोर्ट, उच्च न्यायालय, आंदोलन, हादसा, दुर्घटना, ब्रेकिंग, राष्ट्रपति, सांसद, विधायक, युद्ध, गठबंधन, निवडणूक, राजकारण, राजकीय, ચૂંટણી, ਸਿਆਸਤ, ਚੋਣ, தேர்தல், அரசியல், முதல்வர், பிரதமர், சட்டமன்ற, நாடாளுமன்ற, திமுக, அதிமுக, பாஜக, ఎన్నికల, ಸರ್ಕಾರ, തിരഞ്ഞെടുപ്പ്, സർക്കാർ, नगर निगम, पार्षद, प्रशासन, राहत शिविर, सडक हादस, हादसे, घायल, गिरफ्तार, एफआईआर, जमानत, भूकंप, भूस्खलन, चक्रवात, अलर्ट, शीतलहर, विधेयक, धरना, प्रदर्शनकारी, आरोपी, जिलाधिकारी, कलेक्टर, अपघात, शेतकर, पंचनाम, नुकसान, अवकाळी, महापालिका, जिल्हाधिकारी, मुख्यमंत्री, पालकमंत्री, आमदार, खासदार, বিধানসভ, বিরোধী, মুখ্যমন্ত্রী, প্রধানমন্ত্রী, নির্বাচন, ভোট, পুলিশ, গ্রেফতার, দুর্ঘটনা, জলমগ্ন, ঘূর্ণিঝড়, আদালত, মন্ত্রী, সরকার, রাজনীতি, கனமழை, வெள்ள, விபத்து, கைது, போலீசார், அமைச்சர், ஆளுநர், உயர் நீதிமன்ற, நீதிமன்ற, மாவட்ட ஆட்சியர், புயல், எதிர்க்கட்சி, வாக்குப்பதிவு, வாக்காளர், ఎన్నిక, ముఖ్యమంత్రి, ప్రధాని, మంత్రి, అసెంబ్లీ, ప్రతిపక్ష, పోలీసు, అరెస్ట్, ప్రమాదం, భారీ వర్షా, వరద, తుఫాను, హైకోర్టు, సుప్రీంకోర్టు, కలెక్టర్, అధికారులు',
      2: 'नेता, अदालत, कानून, पुलिस, बाढ, खबर, समाचार, घोटाला, सेना, पाकिस्तान, मंत्रालय, राज्यपाल, அரசு, கட்சி, ప్రభుత్వ, हंगामा, मृत, मौत, जांच, आरोप, जिल्ह, आंदोलक, বিদ্যুৎ, মৃত, আহত, மாவட்ட, விடுமுறை அறிவி, அறிவிப்பு, போராட்ட, పోలీస్, మృతి, ధర్నా, పార్టీ',
      1: 'चीन, अमेरिका, पार्टी, नीति, योजना, स्कूल बंद, স্কুল, এলাকা, பள்ளிகளுக்கு, రాకపోక, जिले, गांवों, बंद, आदेश, बारिश, पाऊस, पावसा, বৃষ্টি, বন্ধ, மழை, জেলা, వర్షా, జిల్లా, గాయ, ठेके',
    },
    domains: ['nytimes.com', 'washingtonpost.com', 'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'cnn.com', 'theguardian.com', 'politico.com', 'axios.com', 'foxnews.com', 'aljazeera.com', 'npr.org', 'economist.com', 'pib.gov.in', 'ndtv.com:2', 'thehindu.com:2', 'indianexpress.com:2', 'hindustantimes.com:2', 'timesofindia.indiatimes.com:2', 'navbharattimes.indiatimes.com:2', 'indiatoday.in:2', 'news18.com:2', 'thewire.in:2', 'scroll.in:2', 'theprint.in:2', 'thequint.com:2', 'firstpost.com:2', 'zeenews.india.com:2', 'aajtak.in:2', 'abplive.com:2', 'bhaskar.com:2', 'jagran.com:2', 'amarujala.com:2', 'livehindustan.com:2', 'lokmat.com:2', 'loksatta.com:2', 'anandabazar.com:2', 'eisamay.com:2', 'divyabhaskar.co.in:2', 'gujaratsamachar.com:2', 'sandesh.com:2', 'jagbani.com:2', 'ptcnews.tv:2', 'dinamalar.com:2', 'dailythanthi.com:2', 'eenadu.net:2', 'sakshi.com:2', 'prajavani.net:2', 'vijaykarnataka.com:2', 'manoramaonline.com:2', 'mathrubhumi.com:2'],
  },
  {
    id: 'sports',
    name: 'Sports',
    emoji: '🏏',
    color: '#84CC16',
    description: 'Cricket, IPL, football, kabaddi, tennis, badminton, chess, F1, Olympics and other sports — matches, players and results.',
    terms: {
      3: 'sports, sport, cricket, cricketer*, ipl, bcci, icc, t20*, t20i, odi*, test match*, test cricket, wicket*, batsman, batsmen, batter*, bowler*, bowling, batting, innings, run chase, sixes, hat-trick, hattrick, maiden century, double century, scorecard, playing xi, playing 11, team india, men in blue, world cup, champions trophy, asia cup, ranji trophy, kabaddi, pro kabaddi, pkl, hockey, football*, soccer, fifa, uefa, premier league, champions league, la liga, isl, tennis, wimbledon, grand slam, badminton, chess, grandmaster*, fide, olympic*, paralympic*, asian games, commonwealth games, formula 1, formula one, f1, grand prix, motogp, nba, nfl, mlb, super bowl, ufc, boxing, wrestling, wrestler*, athletics, javelin, medal*, tournament*, championship*, semi-final*, semifinal*, quarterfinal*, quarter-final*, umpire*, goalkeeper, free kick, transfer window, midfield*, athlete*, olympian*, csk, rcb, srh, lsg, pbks, mumbai indians, chennai super kings, royal challengers, kolkata knight riders, sunrisers, rajasthan royals, delhi capitals, punjab kings, gujarat titans, lucknow super giants, mohun bagan, manchester united, man utd, man city, real madrid, kohli, rohit sharma, hardik pandya, dhoni, bumrah, 🏏, jadeja, tendulkar, dravid, rishabh pant, suryakumar, kl rahul, neeraj chopra, pv sindhu, gukesh, praggnanandhaa, carlsen, mandhana, harmanpreet, chhetri, messi, ronaldo, lebron, federer, nadal, djokovic, alcaraz, verstappen, espncricinfo, cricbuzz, steeplechase, debutant*, fielding, fielder*, centre court, center court, break point*, match point*, straight sets, tiebreak*, tie-break*, stoppage time, clean sheet*, offside, relegat*, dressing room, chinnaswamy, wankhede, eden gardens, chepauk, off-spinner*, leg-spin*, spinner*, pacer*, fast bowl*, run out, lbw, powerplay, super over, final over, last over, personal best, gold medal*, silver medal*, bronze medal*, world champion*, world record, half-time, halftime, quarterback, touchdown*, home run*, three-pointer*, buzzer beater, slam dunk, var, el clasico, kho kho, kho-kho, squash, table tennis, cycling, tour de france, archery, shooting world cup, ro-ko',
      2: 'match, matches, stadium, captain*, toss, overs, coach, striker, derby, kkr, east bengal, arsenal, liverpool, chelsea, barcelona, virat, hitman, msd, thala, sachin, ashwin, ⚽, 🏀, 🎾, 🏸, 🏑, ♟, siraj, shami, gambhir, dream11, trophy, league, marathon, sprinter*, playoffs, final, won the final, squad, dugout, referee*, corner kick, conceded, knockout*, defender*, winger*, first half, second half, podium, ranking*, javelin throw, bowled, at the half',
      1: 'pitch, runs, player, players, team, goal, scored, penalty, win, won, beat, victory, series, 🏆, 🥇, over, ball, balls, coach*, crowd, sets, debut, record, silver, bronze, champion*, points table, chase, spin, corner, fans, bat, seed, sprint, relay',
    },
    hinglish: {
      3: 'khiladi*, chhakka, chakka, chhakke, chakke, chauka, chauke, ballebaaz*, ballebaz*, gendbaaz*, gendbaz*, kushti, pehelwan*, pahalwan*, last over, aakhri over, aakhri ball, match jeet, match haar, fielding, kya throw',
      2: 'khel, jeet, jeeta, jeete, over me, ball me, match, wicket, catch chhoda, haar gaye, jeet gaye, goal',
      1: 'maidan, ball, throw',
    },
    indic: {
      3: 'क्रिकेट, आईपीएल, बीसीसीआई, मैच, खिलाड, टीम इंडिया, विकेट, बल्लेबाज, गेंदबाज, शतक, अर्धशतक, छक्क, चौका, चौके, चौकों, कप्तान, सेमीफाइनल, टूर्नामेंट, विश्व कप, वर्ल्ड कप, कबड्डी, हॉकी, फुटबॉल, बैडमिंटन, टेनिस, शतरंज, ओलंपिक, पदक, कुश्ती, पहलवान, एथलीट, कोहली, धोनी, बुमराह, ম্যাচ, ফুটবল, ক্রিকেট, મેચ, ਕਬੱਡੀ, ਹਾਕੀ, ਖੇਡ, கிரிக்கெட், ஐபிஎல், மேட்ச், விக்கெட், கேப்டன், கபடி, கால்பந்து, ஒலிம்பிக், தடகள, சிஎஸ்கே, தோனி, கோலி, உலகக் கோப்பை, சதம், ఆటగాడు, ఆటగాళ్ల, సెంచరీ, కెప్టెన్, ఫుట్‌బాల్, కోహ్ల, ಪಂದ್ಯ, ಆಟಗಾರ, ಆರ್‌ಸಿಬಿ, ക്രിക്കറ്റ്, ഫുട്ബോൾ, ഐപിഎൽ, चौथा टेस्ट, आखिरी ओवर, आखिरी गेंद, स्वर्ण पदक, रजत पदक, कांस्य, एशियाई खेल, राष्ट्रमंडल खेल, भाला फेंक, नीरज चोप, षटकार, चौकार, फलंदाज, गोलंदाज, खो-खो, धावसंख्या, सामन्या, कर्णधार, खेळाडू, सुवर्णपदक, গোল, মোহনবাগান, ইস্টবেঙ্গল, ডার্বি, ব্যাটিং, ব্যাটার, বোলার, উইকেট, ছক্কা, সেঞ্চুরি, খেলোয়াড, ফাইনাল, বিশ্বকাপ, অলিম্পিক, টুর্নামেন্ট, சிக்ஸர், சிக்ஸ், பவுண்டரி, பேட்டிங், பந்துவீச்ச, பந்துவீச்சாள, வீராங்கனை, தங்கப் பதக்க, பதக்க, இந்திய அணி, சேப்பாக்க, மைதான, சிலம்பம், போட்டியில், கோப்பை, క్రికెట్, వికెట్, బ్యాటింగ్, బౌలింగ్, సిక్స్, ఓవర్, స్టేడియం, బ్యాడ్మింటన్, టెన్నిస్, కబడ్డీ, పతకం, ఫైనల్లో, ప్రపంచ కప్, టోర్నీ, క్రీడాకారు',
      2: 'खेल, ओवर, पारी, टॉस, फाइनल, स्टेडियम, चैंपियन, ट्रॉफी, खिताब, रोहित, சாம்பியன், போட்டி, வீரர், பந்து, அணி, జట్టు, മത്സര, കളി, ತಂಡಕ್ಕೆ, ತಂಡದ, ತಂಡವು, ತಂಡ, सामना, स्पर्ध, गेंद, चेंडू, हरा, दौड, मुकाबल, মাঠ, দল, ম্যাচে, জিতল, খেলা, রান, பந்தில், விளையாட்ட, ఆట, మ్యాచ్, జట్ట, పరుగు, గెలిచ',
      1: 'गोल, जीत, मैदान, रन, क्रमांक, जिंक, स्पर्धा, মিনিট, রান, గెలుప, வெற்றி',
    },
    domains: ['espn.com', 'espn.in', 'espncricinfo.com', 'cricbuzz.com', 'iplt20.com', 'bcci.tv', 'icc-cricket.com', 'sportstar.thehindu.com', 'sports.ndtv.com', 'sportskeeda.com', 'thebridge.in', 'khelnow.com', 'prokabaddi.com', 'indiansuperleague.com', 'olympics.com', 'fifa.com', 'uefa.com', 'premierleague.com', 'formula1.com', 'nba.com', 'chess.com', 'lichess.org', 'fancode.com'],
  },
  {
    id: 'culture',
    name: 'Culture & Entertainment',
    emoji: '🎬',
    color: '#D946EF',
    description: 'Movies, OTT and TV, music, gaming, art, food, travel, festivals and internet culture.',
    terms: {
      3: 'movie*, cinema, netflix, hbo, disney, marvel, trailer, tv show*, anime, manga, album*, spotify, concert*, rapper, playlist, gaming, gamer*, video game*, nintendo, playstation, xbox, gta, minecraft, esports, bgmi, painting*, museum, photography, photographer*, fashion, recipe*, cooking, restaurant*, celebrity, oscar*, bollywood, tollywood, kollywood, mollywood, ott, web series, jiohotstar, hotstar, jiocinema, zee5, sonyliv, prime video, box office, blockbuster, biopic, filmfare, bigg boss, reality show*, street food, foodie, itinerary, shah rukh, shahrukh, srk, salman khan, rajinikanth, prabhas, allu arjun, thalapathy, arijit, ar rahman, a.r. rahman, fdfs, pandal hopping, curry, curries, biryani recipe, olive oil, roast*, simmer*, saut*, tablespoon*, teaspoon*, marinat*, tamarind, poha, upma, sambar, paneer, dal, chutney, pickle recipe, homestay*, sunset point, road trip*, solo trip, travel guide, backpack*, hill station*, season finale, finale, last episode, new episode*, plot twist, soundtrack, screenplay, cinematograph*, novelist*, poem*, poet*, poetry, orchestra, symphony, live in concert, vinyl, exhibition, sculpture, streaming on, theatrical, first look, rahman, folk song*, comic book*, dessert*, bakery, baking, sourdough, noodles, cuisine*',
      2: 'film*, music, song*, game, games, travel, art, teaser, actor*, actress*, director, singer*, ghazal, qawwali, trek*, sitcom, standup, stand-up, pvr, inox, multiplex, pandal*, ranbir, new season, trip, chaat, momos, dosa, idli, vada pav, pav bhaji, pani puri, golgappa*, chole bhature, kebab*, thali, dhaba, 🎬, 🍿, cook, cooked, cooks, spice*, spicy, sauce, dish, dishes, flavour*, flavor*, delicious, tasty, train journey, vacation, tourist*, viewpoint, heritage, episode, binge*, cinema hall, breakfast, novel, novels, theatre, theater, dance, dancer*, ghee, garlic, onions, guitar*, encore',
      1: 'series, episode*, artist*, steam, photo, food, culture, diwali, holi, durga puja, pongal, onam, navratri, ganesh chaturthi, lohri, baisakhi, bihu, eid, christmas, biryani, chai, hotel*, 🎶, 🎵, eat, ate, coast, coffee, tea, season, wedding*, festival*, menu, kitchen, dinner, lunch, fish, rice, beans, beach, sunset, holiday*, temple*, stage, band, tour, character*, script, writer*, scene*, performance*, tomato*',
    },
    hinglish: {
      3: 'gaana, gaane, gaano, picture dekhi, purani film, film dekhi, movie dekhi, gana suna, gaane sun, recipe, masala, rajma, tadka, paratha, paratha*, sabzi, biryani, shayari, web series, dhun',
      2: 'filmi, natak, serial, safar, ghumna, ghoomna, mithai, khana, chaat, dhaba, nashta, kahan milti, kahan milta, film, pyaz, pyaaz, tamatar, daal, bhuno, pakao, pakana, swaad, swad, dialogue, ghoomne, ghumne, pahad, kahani, kahaniyan, gana, banane ka tarika, chawal',
      1: 'khane, aanch, chai',
    },
    indic: {
      3: 'फिल्म, सिनेमा, सिनिम, बॉलीवुड, वेब सीरीज, ओटीटी, गाना, गाने, गानों, संगीत, अभिनेता, अभिनेत्री, ट्रेलर, बॉक्स ऑफिस, नेटफ्लिक्स, धारावाहिक, रेसिपी, मूवी, गेमिंग, चित्रपट, पर्यटन, ਫ਼ਿਲਮ, திரைப்பட, சினிமா, பாடல், நடிகர், நடிகை, டிரெய்லர், தியேட்டர், இயக்குநர், சமையல், ரஜினி, చిత్రం, పాటలు, ట్రైలర్, దర్శకుడు, థియేటర్, టాలీవుడ్, നടൻ, നടി, ഗാന, दाल मखनी, सब्जी, मसाला, मसाले, पनीर, पराठा, चटनी, धीमी आंच, तडका, गीत, नाटक, कविता, कवि, उपन्यास, कहानियां, लोकगीत, नृत्य, पंचायत सीजन, नया सीजन, नए सीजन, घाट, कुल्हड, मेला, लता जी, पुरणपोळी, भाजी, फोडणी, पाककृती, कादंबरी, गाणं, गाणी, मालिका, रंगभूमी, सिनेमागृह, ইলিশ, রান্না, রেসিপি, গান, সিনেমা, কবিতা, উপন্যাস, নাটক, অভিনেতা, অভিনেত্রী, পুজো, বেড়াতে, মিষ্টি, বিরিয়ানি, சாம்பார், குழம்பு, மசாலா, பிரியாணி, ரெசிபி, பாட்டு, கவிதை, நாவல், சுற்றுலா, இசையமைப்ப, படத்தின், வெப் சீரிஸ், சுவை, సినిమా, కూర, వంకాయ, బిర్యానీ, వంటకం, పాట, కవిత, నవల, హీరో, హీరోయిన్, వెబ్ సిరీస్, రుచి, పర్యాటక, సంగీత, నటుడు, నటి',
      2: 'एक्टर, सीरियल, कलाकार, शायरी, घूमने, ट्रिप, প্যান্ডেল, व्यंजन, गान, चित्र, गायक, ছবি, ਗਾਇਕ, படம், இசை, பயண, ಸಿನಿಮಾ, ಹಾಡು, चाट, ढाबा, समोसा, बिरयानी, नाश्ता, स्वाद, पकाए, पकाने, भिगो, मक्खन, प्याज, टमाटर, अभिनय, किरदार, सीजन, डाळ, शिजव, चव, तिखट, দৃশ্য, মশলা, ছবিটা, পর্দা, சமைய, பருப்ப, தேங்காய், காட்சி, வாசனை, நடிப்பு, క్లైమాక్స్, వేయించ, వండ, పల్లీ, నటన, సీన్',
      1: 'हीरो, यात्रा, सीजन, होटल, खाना, त्योहार, दिवाली, होली, गरबा, पुजो, பொங்கல், चाय, मिठाई, आंच, படத்தை, పొడి',
    },
    domains: ['imdb.com', 'letterboxd.com', 'spotify.com', 'open.spotify.com', 'twitch.tv', 'rottentomatoes.com', 'music.apple.com', 'soundcloud.com', 'netflix.com', 'primevideo.com', 'hotstar.com:2', 'jiohotstar.com:2', 'jiocinema.com:2', 'zee5.com:2', 'sonyliv.com:2', 'bollywoodhungama.com', 'filmcompanion.in', 'pinkvilla.com', 'koimoi.com', 'sacnilk.com', 'gaana.com', 'jiosaavn.com', 'wynk.in', 'bookmyshow.com'],
  },
  {
    id: 'humor',
    name: 'Humor & Memes',
    emoji: '😂',
    color: '#FB7185',
    description: 'Jokes, memes, shitposts and genuinely funny posts.',
    terms: {
      3: 'lmao, lmfao, rofl, meme*, shitpost*, hilarious, comedy, humor, humour, nobody:, me when, pov:, unhinged, cursed, touch grass, iykyk, "i\'m crying", im crying, sharma ji, sharmaji, relatable, indian parents, indian dad*, indian mom*, landlord:, me:, my mom:, my dad:, my wife:, my husband:, wife:, husband:, my cat, every indian, every indian wedding, british people, adulting, dad joke*, stand-up comedy, plot twist:, nobody asked',
      2: 'lol, 😂, 🤣, 💀, funny, joke*, haha*, roast*, mummy:, relatives, literally me, introvert*, my brain:, uncle:, aunty:, therapist:',
      1: 'bro, be like, based, ratio, no way, 😭, savage, mom:, papa:, aunty, uncle',
    },
    hinglish: {
      3: 'mazaak, mazak, majak, chutkula, chutkule, mummy:, papa:, main:, rishtedar, padosi, sharma ji ka beta',
      2: 'hasi, hassi, hansi, shaadi me',
      1: 'mummy, rishta, alarm',
    },
    indic: {
      3: 'मीम, चुटकुल, मजाक, कॉमेडी, हास्य, நகைச்சுவை, மீம், காமெடி, కామెడీ, തമാശ, पत्नी:, पति:, बीवी:, टीचर:, पप्पू, बायको म्हणाली, नवरा, विनोद, चुटकुला, মা বলেছে, বউ:, কৌতুক, অম্মা:, அம்மா:, அப்பா:, ஜோக், అమ్మ:, నాన్న:, జోక్, నవ్వ',
      2: 'हंसी, हंस, फनी, व्यंग्य, ठहाक, মজা, सिरियस, হাসি, சிரிப்ப, కామెడి',
      1: 'पति, पत्नी, बायको',
    },
  },
  {
    id: FALLBACK_CATEGORY_ID,
    name: 'Other',
    emoji: '📦',
    color: '#A1A1AA',
    description: 'Anything that does not clearly fit another category.',
    terms: {},
  },
];

/** Parse a comma separated term list. Quoted terms may contain commas. */
export function splitTerms(list: string | undefined): string[] {
  if (!list) return [];
  const out: string[] = [];
  const re = /\s*"([^"]+)"\s*|([^,]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(list))) {
    const term = (m[1] ?? m[2] ?? '').trim().toLowerCase();
    if (term) out.push(term);
  }
  return out;
}

/** "ndtv.com:2" → ["ndtv.com", 2]; plain domains weigh 3. */
export function parseDomain(entry: string): [string, number] {
  const i = entry.lastIndexOf(':');
  if (i < 0) return [entry, 3];
  const w = Number(entry.slice(i + 1));
  return [entry.slice(0, i), Number.isFinite(w) ? w : 3];
}
