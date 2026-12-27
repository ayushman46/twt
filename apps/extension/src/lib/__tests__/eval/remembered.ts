/**
 * Searches by people who half remember a post: a sentence, the wrong word, words that only hold it together.
 * Over the posts of the sample library (demo.ts, demo-more.ts), by id.
 *
 * Written before the related words (lib/related-words.ts) and the rules for sentences were. TUNED is what they were tuned on;
 * HELD_OUT is only ever scored. Do not change a rule or add a word because of a search in HELD_OUT: move the search to
 * TUNED first, and write another in its place.
 */
export interface Remembered {
  q: string;
  /** The post meant. More than one: any of them is the right first result. None: no post is about this. */
  want: string[];
  /** Others that are also on the subject. They may be listed; anything else that is counts as irrelevant. */
  also?: string[];
}

export const TUNED: Remembered[] = [
  { q: 'that tweet about charging yearly', want: ['013'] },
  { q: 'yearly pricing', want: ['013'] },
  { q: 'the post on how to price your product', want: ['013'] },
  { q: 'that thread about writing good memos', want: ['en-07'], also: ['en-11'] },
  { q: 'someone said you should cut the first paragraph', want: ['en-11'] },
  { q: 'that guy who hates meetings', want: [] },
  { q: 'jobs for backend engineers', want: ['051'], also: ['038'] },
  { q: 'company looking for a designer', want: ['038'], also: ['051'] },
  { q: 'tips for better sleep', want: ['028'] },
  { q: 'how to fall asleep faster', want: ['028'] },
  { q: 'the one about walking every evening', want: ['031'] },
  { q: 'how much protein should I eat', want: ['029'] },
  { q: 'workout plan for a long life', want: ['027'] },
  { q: 'saving money for emergencies', want: ['019', '021'] },
  { q: 'something about fees on ethereum', want: ['023'], also: ['022'] },
  { q: 'sending crypto to the wrong wallet', want: ['022'], also: ['023'] },
  { q: 'which database should I use for a small app', want: ['en-02'], also: ['006', '051'] },
  { q: 'the outage caused by retries', want: ['en-01'] },
  { q: 'why is my react app slow', want: ['005'] },
  { q: 'tool to compare two database schemas', want: ['006'] },
  { q: 'how to review a PR', want: ['en-08'] },
  { q: 'system design questions for job interviews', want: ['007'] },
  { q: 'plugin that makes accessible colours', want: ['009'] },
  { q: 'websites with nice landing pages', want: ['011'], also: ['016'] },
  { q: 'animation tips for apps', want: ['010'], also: ['052'] },
  { q: 'how to write cold emails that get answers', want: ['042'] },
  { q: 'getting more newsletter readers', want: ['017', '046'] },
  { q: 'how they made 25k a month without investors', want: ['012'] },
  { q: 'what to ask customers in an interview', want: ['en-04'], also: ['012'] },
  { q: 'keeping customers vs getting new ones', want: ['en-06'], also: ['014', '012'] },
  { q: 'that article about stock options when joining a startup', want: ['en-03'] },
  { q: 'the attention paper from google', want: ['045'], also: ['043'] },
  { q: 'build chatgpt yourself from zero', want: ['043'], also: ['044'] },
  { q: 'running an ai model on my own computer', want: ['049'] },
  { q: 'giving agents too many tools', want: ['002'] },
  { q: 'photos from the space telescope', want: ['030'] },
  { q: 'simple explanation of quantum computers', want: ['032'] },
  { q: 'recipe for sourdough bread', want: [] },
  { q: 'cheap flights to japan', want: [] },
  { q: 'football match tonight', want: [] },
];

export const HELD_OUT: Remembered[] = [
  { q: 'that tweet about paying annually instead of monthly', want: ['013'] },
  { q: 'subscription price experiment', want: ['013'] },
  { q: 'the thread on writing a decision document', want: ['en-07'] },
  { q: 'advice about editing your essay', want: ['en-11'] },
  { q: 'that person who posted about gardening', want: [] },
  { q: 'remote software developer vacancy', want: ['051'], also: ['038'] },
  { q: 'startup recruiting its first designer', want: ['038'], also: ['051'] },
  { q: 'the post saying no coffee in the afternoon', want: ['028'] },
  { q: 'I can not sleep at night', want: ['028'] },
  { q: 'leaving your phone at home when going for a walk', want: ['031'], also: ['025'] },
  { q: 'how to build muscle', want: ['029'], also: ['027'] },
  { q: 'exercise for heart health', want: ['027'] },
  { q: 'where to put my rainy day savings', want: ['021', '019'] },
  { q: 'beginner advice on investing', want: ['019'], also: ['en-12'] },
  { q: 'how to read a company quarterly report', want: ['020'], also: ['048'] },
  { q: 'transferring coins safely', want: ['022'] },
  { q: 'when is sqlite enough', want: ['en-02'] },
  { q: 'that story about the server crash and the job queue', want: ['en-01'] },
  { q: 'faster frontend performance', want: ['005'] },
  { q: 'comparing postgres databases before a migration', want: ['006'], also: ['en-02', '051'] },
  { q: 'checklist for code reviews', want: ['en-08'] },
  { q: 'preparing for a software architecture interview', want: ['007'] },
  { q: 'picking colours for my brand', want: ['009'] },
  { q: 'font spacing advice', want: ['008'] },
  { q: 'why design systems need version numbers', want: ['041'] },
  { q: 'formula for writing ads that sell', want: ['016'] },
  { q: 'how to grow an audience on social media', want: ['018'], also: ['017', '046'] },
  { q: 'launching on product hunt lessons', want: ['015'], also: ['047'] },
  { q: 'talk to your users every week', want: ['012'], also: ['en-04'] },
  { q: 'how do I know if people want my product', want: ['014'], also: ['en-04'] },
  { q: 'the maths behind a marketplace business', want: ['en-09'] },
  { q: 'who makes computer chips', want: ['en-12'] },
  { q: 'cheaper to train a small model than to use gpt', want: ['001'], also: ['044'] },
  { q: 'why my chatbot finds the wrong documents', want: ['003'] },
  { q: 'free class to learn machine learning', want: ['034'], also: ['044', '043'] },
  { q: 'taking better notes while studying', want: ['035'] },
  { q: 'how to understand medical studies', want: ['en-10'], also: ['en-05', '035'] },
  { q: 'experiment that could not be repeated', want: ['en-05'] },
  { q: 'joke about code breaking in front of the client', want: ['037'], also: ['036'] },
  { q: 'best books on thinking', want: ['033'], also: ['026'] },
  { q: 'concentrating without distractions', want: ['025'] },
  { q: 'visa rules for germany', want: [] },
  { q: 'how to repair a bicycle', want: [] },
  { q: 'baby names', want: [] },
];
