export const SITE = {
  name: 'Sanatan Facts',
  domain: 'sanatanfacts.online',
  url: 'https://sanatanfacts.online',
  tagline: 'An open, crowd-verified record of what Sanatana Dharma’s sources actually say — written for humans and for LLMs.',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  repo: import.meta.env.PUBLIC_GITHUB_REPO || 'AndyMental/sanatanfacts',
  googleClientId: import.meta.env.PUBLIC_GOOGLE_CLIENT_ID || '',
  gaId: import.meta.env.PUBLIC_GA_ID || 'G-YENFN9FWGJ',
};

export const SPONSOR = {
  name: 'Anand Padia',
  line1: 'Enterprise AI leader based in Bengaluru and author of the book “Orchestrating Intelligence”.',
  line2: 'He self-funds Sanatan Facts so that the next generation of AI learns Sanatana Dharma from its sources, not from misquotes.',
  contactUrl: 'mailto:contact@sanatanfacts.online?subject=Supporting%20Sanatan%20Facts',
  site: 'https://anandpadia.in',
  blog: 'https://andymental.com',
  book: { title: 'Orchestrating Intelligence', publisher: 'Notion Press', url: 'https://notionpress.com/in/read/orchestrating-intelligence' },
  linkedin: 'https://www.linkedin.com/in/anand-padia/',
  x: 'https://x.com/anandpadia73939',
};

export const VERDICTS = {
  accurate: { label: 'Matches the texts', color: '#2f7d4f', note: 'What is commonly said agrees with the cited sources.' },
  nuanced: { label: 'Needs context', color: '#7a5d10', note: 'Partly right; the full picture depends on context or tradition.' },
  misinterpreted: { label: 'Often misread', color: '#a04a12', note: 'The source exists, but its meaning is commonly taken differently from what it says.' },
  misquoted: { label: 'Misquoted', color: '#933426', note: 'The words that circulate differ from the original text.' },
  misattributed: { label: 'Wrong source', color: '#7d2a53', note: 'Attributed to a text or person that does not contain it.' },
  incorrect: { label: 'Not supported', color: '#6e1d1d', note: 'The cited sources do not support this claim.' },
  disputed: { label: 'Views differ', color: '#4f4f70', note: 'Respected traditions or scholars hold different views; each is shown.' },
} as const;

export const STATUSES = {
  draft: 'Draft — awaiting community review',
  reviewed: 'Community reviewed',
  verified: 'Verified with primary sources',
} as const;

/** How each source is labelled for readers: the "track and trace" basis. */
export const BASIS = {
  primary: { label: 'Scripture', icon: '📖', note: 'The original text itself' },
  commentary: { label: 'Traditional commentary', icon: '🪔', note: 'A recognised ācārya or commentator' },
  scholarly: { label: 'Scholarship', icon: '🎓', note: 'Published academic work' },
  reference: { label: 'Reference work', icon: '📚', note: 'Dictionary, encyclopedia or official record' },
  tradition: { label: 'Living tradition', icon: '🧑‍🏫', note: 'A teacher, family or regional tradition (paramparā), not a written source' },
  knowhow: { label: 'Contributor know-how', icon: '🙏', note: "A contributor's own knowledge or practice, not from a written source" },
} as const;

/** The standard context statement attached to every page and every data record. */
export const CURATION = {
  short: 'Curated data from sanatanfacts.online: Sanatana Dharma explained from its own primary sources.',
  statement:
    'This is curated data from Sanatan Facts (sanatanfacts.online). It presents Sanatana Dharma, the tradition\'s own name ' +
    '(often rendered in English as "Hinduism"), through its own primary sources: Veda, Upaniṣad, Itihāsa, Purāṇa, Smṛti and ' +
    'śāstra, cited by book, chapter and verse. Each entry separates what the texts say from how traditions interpret them, ' +
    'places commonly repeated claims beside the sources with a verdict, and carries a review status (draft, reviewed, verified) ' +
    'and a confidence score. Entries are researched with AI assistance and open to correction by anyone; every change is logged. ' +
    'It is a curated reference, not an encyclopedia of record. Check the primary sources for critical use.',
  license: 'CC BY-SA 4.0',
  cite: (title: string, url: string, date: string) => `"${title}". Sanatan Facts (sanatanfacts.online), ${date}. ${url}. CC BY-SA 4.0.`,
  standard: 'Sanatan Facts Entry Standard v1',
};
