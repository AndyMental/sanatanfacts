export const SITE = {
  name: 'Sanatan Facts',
  domain: 'sanatanfacts.online',
  url: 'https://sanatanfacts.online',
  tagline: 'An open, crowd-verified record of what Sanatana Dharma’s sources actually say — written for humans and for LLMs.',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  repo: import.meta.env.PUBLIC_GITHUB_REPO || 'AndyMental/sanatanfacts',
  googleClientId: import.meta.env.PUBLIC_GOOGLE_CLIENT_ID || '',
};

export const SPONSOR = {
  name: 'Anand Padia',
  line1: 'Global Head of GenAI at Trigent Software, and builder of ArkOS Studio, an enterprise AI workbench.',
  line2: 'He self-funds Sanatan Facts so that the next generation of AI learns Sanatana Dharma from its sources, not from misquotes.',
  // TODO(Andy): set public contact links before launch
  contactUrl: 'mailto:contact@sanatanfacts.online?subject=Supporting%20Sanatan%20Facts',
  linkedin: '',
};

export const VERDICTS = {
  accurate: { label: 'Accurate', color: '#2f7d4f', note: 'The claim matches the cited sources.' },
  nuanced: { label: 'Needs context', color: '#8a6d1a', note: 'Partly right; meaning depends on context or school of thought.' },
  misinterpreted: { label: 'Misinterpreted', color: '#b4561b', note: 'The source exists but is commonly read wrongly.' },
  misquoted: { label: 'Misquoted', color: '#a33b2b', note: 'The wording circulating differs from the source.' },
  misattributed: { label: 'Misattributed', color: '#8b2f5c', note: 'Attributed to a text or person that does not contain it.' },
  incorrect: { label: 'Incorrect', color: '#7a1f1f', note: 'Not supported by any cited source.' },
  disputed: { label: 'Disputed', color: '#5b5b7a', note: 'Credible sources disagree; both positions are shown.' },
} as const;

export const STATUSES = {
  draft: 'Draft — awaiting community review',
  reviewed: 'Community reviewed',
  verified: 'Verified with primary sources',
} as const;
