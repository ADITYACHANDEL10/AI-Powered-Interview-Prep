import { reviewTopology } from '../topologyRules.js';
import {
  scoreTechnicalCoverage,
  scoreStructuralClarity,
  clarityLabel,
  paceLabel,
  fillerLabel,
  fillerRate,
  topFillerWord,
  verdict,
} from '../../../shared/deliveryScoring.js';

/** A score or null — never a plausible-looking substitute for a missing one. */
const numberOrNull = (value) =>
  value == null || !Number.isFinite(Number(value)) ? null : Number(value);

/**
 * Deterministic feedback engine.
 *
 * This is not a stub that returns lorem ipsum. It is a real, rule-based
 * interviewer that produces specific, defensible feedback with no network call,
 * so the entire product works with the API key switched off. When a hosted
 * model IS configured, these same structured facts are what ground its prompt.
 *
 * Same async signature as the hosted providers so the factory can treat all
 * three identically.
 */

const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];

/** Cheap deterministic hash so identical input yields identical wording. */
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}

const STOP = new Set(
  'the a an and or but so to of in on for with at by from as is are was were be been being this that these those it its i you we they he she my our your their have has had do does did will would can could should about into over under then than there here what which who how why when where more most some any all each'.split(
    ' ',
  ),
);

/** Surface the candidate's own salient nouns so feedback can quote them back. */
function keyPhrases(text, limit = 4) {
  const counts = new Map();
  for (const raw of String(text || '').toLowerCase().split(/[^a-z0-9+#.]+/)) {
    if (raw.length < 4 || STOP.has(raw)) continue;
    counts.set(raw, (counts.get(raw) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
}

/* -------------------------------------------------------------------------- */
/* 1. Job description parsing (heuristic)                                       */
/* -------------------------------------------------------------------------- */

const SKILL_DICTIONARY = [
  'React', 'Vue', 'Angular', 'Svelte', 'TypeScript', 'JavaScript', 'Node.js', 'Express',
  'Next.js', 'GraphQL', 'REST', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Kafka',
  'RabbitMQ', 'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'Terraform', 'CI/CD',
  'Python', 'Go', 'Rust', 'Java', 'Kotlin', 'Swift', 'HTML', 'CSS', 'Tailwind',
  'Webpack', 'Vite', 'Jest', 'Vitest', 'Playwright', 'Cypress', 'WebSockets',
  'Web Audio', 'Accessibility', 'WCAG', 'Performance', 'Microservices', 'gRPC',
  'Elasticsearch', 'Sass', 'Redux', 'Zustand', 'Figma', 'Storybook',
];

const QUESTION_BANK = {
  behavioural: [
    { prompt: 'Tell me about a time you disagreed with a technical decision on your team. What did you do?', expectedSignals: ['specific situation', 'your position', 'how it resolved', 'what you learned'] },
    { prompt: 'Describe the hardest bug you have debugged. Walk me through how you found it.', expectedSignals: ['reproduction', 'isolation', 'root cause', 'the fix', 'prevention'] },
    { prompt: 'Tell me about something you shipped that you were proud of, and why.', expectedSignals: ['your role', 'the constraint', 'the outcome', 'measurable impact'] },
  ],
  technical: [
    { prompt: 'How would you improve the load performance of a slow React page?', expectedSignals: ['profiling', 'code splitting', 'memoization', 'bundle size', 'lazy loading', 'caching'] },
    { prompt: 'Explain the difference between optimistic and pessimistic UI updates, and when you would use each.', expectedSignals: ['optimistic update', 'rollback', 'latency', 'conflict handling'] },
    { prompt: 'How do you keep a large codebase type-safe as it grows?', expectedSignals: ['strict mode', 'shared types', 'boundaries', 'generated types', 'CI checks'] },
    { prompt: 'Walk me through what happens from typing a URL to the page rendering.', expectedSignals: ['DNS', 'TCP/TLS', 'request', 'critical rendering path', 'hydration'] },
  ],
  'system-design': [
    { prompt: 'Design the backend for a URL shortener that handles heavy read traffic.', expectedSignals: ['hashing', 'read replicas', 'caching', 'load balancer', 'database choice'] },
    { prompt: 'Design a notification system that delivers to email, push and in-app.', expectedSignals: ['message queue', 'fan-out', 'retry', 'idempotency', 'rate limiting'] },
  ],
};

function detectSeniority(text) {
  const t = text.toLowerCase();
  if (/\b(staff|principal|lead|architect)\b/.test(t)) return 'staff';
  if (/\b(senior|sr\.?|5\+ years|6\+ years|7\+ years)\b/.test(t)) return 'senior';
  if (/\b(junior|jr\.?|graduate|entry[- ]level|intern)\b/.test(t)) return 'junior';
  return 'mid';
}

function extractRoleTitle(text) {
  const patterns = [
    /(?:hiring|seeking|looking for|role[:\s]+a?n?)\s+([A-Z][A-Za-z/ ]{4,40}?(?:Engineer|Developer|Designer|Manager|Architect))/,
    /\b((?:Senior|Junior|Staff|Lead|Principal)?\s?(?:Frontend|Front-end|Backend|Back-end|Full[- ]?Stack|Software|Web|Mobile)\s?(?:Engineer|Developer))\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1].replace(/\s+/g, ' ').trim();
  }
  return 'Software Engineer';
}

/**
 * Pull an employer name out of the description.
 *
 * Returns '' rather than guessing when no phrasing matches, because the upload
 * controller prefers whatever the user typed in the form and only falls back to
 * this. Reporting a wrong company is worse than reporting none: the dashboard
 * says "Unspecified company", which is honest, and the user can correct it.
 */
function extractCompany(text) {
  const patterns = [
    /\b(?:at|join|joining)\s+([A-Z][A-Za-z0-9&.'-]{1,24}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,24}){0,2})(?:\s+(?:we|is|are|as)\b|,|\.)/,
    /\b([A-Z][A-Za-z0-9&.'-]{1,24}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,24}){0,2})\s+is\s+(?:hiring|looking for|seeking)\b/,
    /^\s*(?:company|employer|about)\s*[:\-]\s*([A-Za-z0-9&.'\- ]{2,40})$/im,
  ];
  const STOP = /^(we|our|the|this|you|your|a|an|is|are|as|and|remote|hybrid|full|part)$/i;
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const name = match[1].replace(/\s+/g, ' ').trim();
    if (name.length >= 2 && !STOP.test(name)) return name;
  }
  return '';
}

function analyseJobDescription({ text, filename }) {
  const source = String(text || '');
  const seniority = detectSeniority(source);
  const roleTitle = extractRoleTitle(source);

  const skills = SKILL_DICTIONARY.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(source);
  }).slice(0, 14);

  const responsibilities = source
    .split(/\n|•|•|\r|(?:\.\s)/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter((line) => line.length > 25 && line.length < 180 && /\b(you|develop|build|design|own|lead|maintain|collaborate|ship|work)\b/i.test(line))
    .slice(0, 8);

  // Build a balanced 5-question set: 1 behavioural, at least 1 system-design,
  // the rest technical, seeded by JD hash so a given JD is stable across runs.
  const seed = hash(source.slice(0, 400));
  const questions = [
    { ...pick(QUESTION_BANK.behavioural, seed), kind: 'behavioural', difficulty: seniority },
    { ...pick(QUESTION_BANK.technical, seed + 1), kind: 'technical', difficulty: seniority },
    { ...pick(QUESTION_BANK.technical, seed + 7), kind: 'technical', difficulty: seniority },
    { ...pick(QUESTION_BANK['system-design'], seed + 2), kind: 'system-design', difficulty: seniority },
    { ...pick(QUESTION_BANK.technical, seed + 13), kind: 'technical', difficulty: seniority },
  ].map((q, i) => ({ id: `q-${i + 1}`, ...q }));

  // De-duplicate the two technical picks if the hash collided.
  const seen = new Set();
  for (const q of questions) {
    let guard = 0;
    while (seen.has(q.prompt) && guard < QUESTION_BANK.technical.length) {
      const alt = pick(QUESTION_BANK.technical, seed + guard + 20);
      q.prompt = alt.prompt;
      q.expectedSignals = alt.expectedSignals;
      guard += 1;
    }
    seen.add(q.prompt);
  }

  return {
    roleTitle,
    company: extractCompany(source),
    seniority,
    sourceFilename: filename || '',
    skills: skills.length ? skills : ['JavaScript', 'React', 'Node.js'],
    responsibilities,
    questions,
    generatedBy: 'mock',
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Next interview turn                                                       */
/* -------------------------------------------------------------------------- */

const PROBES = {
  vague: [
    'Give me the specific example — what exactly did you change?',
    'Concretely, what did you type or build to make that happen?',
    'Walk me one level deeper: what was the actual mechanism?',
  ],
  missedSignal: (signal) => [
    `Where does ${signal} fit into that?`,
    `You didn't touch on ${signal} — how would that factor in?`,
    `What about ${signal}? Talk me through it.`,
  ],
  outcome: [
    'And what was the measurable result?',
    'How did you know it actually worked?',
    'What did that change, in numbers?',
  ],
};

function nextTurn({ history, questionQueue, lastAnswer, expectedSignals }) {
  // Opening turn.
  if (!lastAnswer || !String(lastAnswer).trim()) {
    const first = questionQueue?.[0];
    return {
      text: first?.prompt || 'To start: walk me through a project you know inside out.',
      kind: first?.kind || 'behavioural',
      isFollowUp: false,
      coveredSignals: [],
      missedSignals: expectedSignals || [],
      consumedQuestionId: first?.id || null,
    };
  }

  const coverage = scoreTechnicalCoverage(lastAnswer, expectedSignals || []);
  const wordCount = String(lastAnswer).split(/\s+/).filter(Boolean).length;
  const seed = hash(lastAnswer);
  const askedProbe = history?.filter((h) => h.sender === 'ai' && h.meta?.isFollowUp).length || 0;

  const answerIsThin = wordCount < 40 || coverage.score < 45;

  // Probe at most twice in a row before moving on, so the interview progresses.
  if (answerIsThin && askedProbe < 2) {
    let text;
    let kind = 'technical';
    if (coverage.missed.length) {
      text = pick(PROBES.missedSignal(coverage.missed[0]), seed);
    } else if (wordCount < 40) {
      text = pick(PROBES.vague, seed);
    } else {
      text = pick(PROBES.outcome, seed);
    }
    return {
      text,
      kind,
      isFollowUp: true,
      coveredSignals: coverage.covered,
      missedSignals: coverage.missed,
      technicalScore: coverage.score,
      consumedQuestionId: null,
    };
  }

  // Move on to the next queued question.
  const next = questionQueue?.[0];
  if (!next) {
    return {
      text: 'That covers what I wanted to test. Say "finish" whenever you are ready for your debrief.',
      kind: 'behavioural',
      isFollowUp: false,
      coveredSignals: coverage.covered,
      missedSignals: coverage.missed,
      technicalScore: coverage.score,
      consumedQuestionId: null,
      terminal: true,
    };
  }

  return {
    text: next.prompt,
    kind: next.kind,
    isFollowUp: false,
    coveredSignals: coverage.covered,
    missedSignals: coverage.missed,
    technicalScore: coverage.score,
    consumedQuestionId: next.id,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Canvas review                                                            */
/* -------------------------------------------------------------------------- */

function reviewCanvas({ topology, roleTitle }) {
  const report = reviewTopology(topology);

  const missingComponents = report.findings.map((f) => ({
    title: f.title,
    detail: f.detail,
    severity: f.severity,
    fix: f.fix,
    nodeIds: f.nodeIds || [],
  }));

  const followUpQuestions = [];
  const inv = report.inventory;
  if (inv.database >= 1) followUpQuestions.push('What is your consistency model between the cache and the database?');
  if (inv.loadBalancer >= 1) followUpQuestions.push('How does the load balancer know an instance is unhealthy?');
  if (inv.queue >= 1) followUpQuestions.push('What happens to a message that fails processing three times?');
  if (!followUpQuestions.length) followUpQuestions.push('Where is the first bottleneck as traffic grows 10x?');

  return {
    ...report,
    verdict: report.summary,
    roleTitle: roleTitle || '',
    missingComponents,
    followUpQuestions: followUpQuestions.slice(0, 3),
    reviewedBy: 'mock',
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Session summary                                                          */
/* -------------------------------------------------------------------------- */

function summariseSession({ roleTitle, transcript, metrics, topologyReview }) {
  const answers = (transcript || []).filter((t) => t.sender === 'candidate');
  const fullText = answers.map((a) => a.text).join(' ');
  const phrases = keyPhrases(fullText);

  const strengths = [];
  const improvements = [];

  // Delivery-driven observations, all from measured numbers.
  const pace = metrics?.wpm || 0;
  if (pace >= 130 && pace <= 165) strengths.push(`You held a steady ${Math.round(pace)} wpm — right in the range where an interviewer retains what you say.`);
  else if (pace > 0) improvements.push(`Your pace averaged ${Math.round(pace)} wpm (${paceLabel(pace).toLowerCase()}). Aim for 130-160 by pausing at clause boundaries instead of speeding up.`);

  const fr = fillerRate(metrics?.fillerWordCount || 0, metrics?.wordCount || 0);
  // The tally arrives as a ranked list, but read it through the shared helper
  // rather than indexing it: this line used to call .split(',') on what the
  // client actually sent, which threw on every session with a filler rate above
  // three and turned "End & get report" into a 500.
  const worstFiller = topFillerWord(metrics?.topFillers ?? metrics?.fillerWordsMap);
  if (fr <= 2 && (metrics?.wordCount || 0) > 30) strengths.push('You kept filler words rare, which reads as composure.');
  else if (fr > 3) improvements.push(`Filler words ran at ${fr.toFixed(1)} per 100 words (${fillerLabel(fr).toLowerCase()})${worstFiller ? `, mostly "${worstFiller}"` : ''}. A one-second silent pause beats an "um".`);

  if (metrics?.pitchLabel === 'Monotone') improvements.push('Your delivery was fairly monotone. Varying pitch on the words that matter makes an answer sound confident rather than rehearsed.');
  else if (metrics?.pitchLabel === 'Dynamic') strengths.push('Good pitch variation — you sounded engaged rather than flat.');

  // Content-driven observations.
  const avgClarity = answers.length
    ? Math.round(answers.reduce((s, a) => s + scoreStructuralClarity(a.text), 0) / answers.length)
    : 0;
  if (avgClarity >= 70) strengths.push(`Your answers were well structured (${avgClarity}/100 clarity) — context, action and outcome came through.`);
  else if (answers.length) improvements.push(`Answer structure averaged ${avgClarity}/100 (${clarityLabel(avgClarity).toLowerCase()}). Try the STAR shape: situation, task, action, result — and always land the result.`);

  if (topologyReview && topologyReview.findings?.length) {
    const top = topologyReview.findings[0];
    improvements.push(`On the system design, the biggest gap was: ${top.title.toLowerCase()}. ${top.fix}`);
  } else if (topologyReview) {
    strengths.push('Your system design covered the components an interviewer looks for.');
  }

  if (phrases.length && answers.length) {
    strengths.push(`You anchored your answers in concrete detail (${phrases.slice(0, 3).join(', ')}) rather than staying abstract.`);
  }

  // Guarantee at least two of each so the report never looks empty.
  while (strengths.length < 2) strengths.push('You engaged with every question rather than deflecting — that persistence counts.');
  while (improvements.length < 2) improvements.push('Prepare two quantified stories you can adapt to most behavioural prompts, so you are never reaching for an example.');

  // Blend the spoken-answer score with the verified design score when both were
  // measured. When only one was, it stands alone; when neither was, the result
  // is null. The previous fallback substituted 55, which is indistinguishable
  // from a measurement in the report but was a literal nobody derived — and
  // every other unmeasured axis in this codebase reports null precisely so the
  // UI can say "not measured" instead of inventing a middling number.
  const spoken = numberOrNull(metrics?.technicalScore);
  const design = numberOrNull(topologyReview?.score);
  let technicalScore = null;
  if (spoken != null && design != null) technicalScore = Math.round(spoken * 0.6 + design * 0.4);
  else if (spoken != null) technicalScore = Math.round(spoken);
  else if (design != null) technicalScore = Math.round(design);

  const overall = numberOrNull(metrics?.overallScore) ?? technicalScore;
  const summary = answers.length
    ? `${verdict(overall)}. Across ${answers.length} answer${answers.length === 1 ? '' : 's'} for the ${roleTitle || 'role'}, your strongest dimension was ${avgClarity >= 70 ? 'how you structured your reasoning' : 'your willingness to go into specifics'}, and the clearest thing to fix before the real interview is ${improvements[0].replace(/\.$/, '').toLowerCase()}.`
    : 'No answers were recorded, so there is nothing to debrief yet. Run a full round and the report will fill in.';

  return {
    feedbackSummary: summary,
    technicalScore,
    strengths: strengths.slice(0, 4),
    improvements: improvements.slice(0, 4),
    generatedBy: 'mock',
  };
}

export const mockEngine = {
  name: 'mock',
  async parseJobDescription(input) {
    return analyseJobDescription(input);
  },
  async nextTurn(input) {
    return nextTurn(input);
  },
  async reviewCanvas(input) {
    return reviewCanvas(input);
  },
  async summariseSession(input) {
    return summariseSession(input);
  },
};
