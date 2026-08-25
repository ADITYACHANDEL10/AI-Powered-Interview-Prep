import { store } from '../store/index.js';

/**
 * Sample job descriptions.
 *
 * These exist so a fresh clone is immediately usable: land on the dashboard,
 * pick a role, start an interview. No PDF, no API key, no MongoDB. The
 * `expectedSignals` are what the deterministic scorer checks answers against,
 * so they are written as short checkable noun phrases rather than prose.
 */
export const SAMPLE_JOB_DESCRIPTIONS = [
  {
    roleTitle: 'Frontend Engineer',
    company: 'Meridian Health',
    seniority: 'mid',
    sourceFilename: 'sample-frontend-engineer.pdf',
    skills: ['React', 'TypeScript', 'Accessibility', 'Performance', 'Vite', 'Jest', 'CSS'],
    responsibilities: [
      'Build and maintain patient-facing interfaces used by 40,000 clinicians daily.',
      'Own the accessibility standard for the product and hold it at WCAG 2.2 AA.',
      'Profile and fix performance regressions before they reach production.',
      'Partner with design to turn Figma specs into a reusable component library.',
    ],
    benchmarks: {
      technicalAccuracy: 75,
      pacing: 80,
      fillerControl: 80,
      architecturalCompleteness: 65,
      structuralClarity: 78,
    },
    questions: [
      {
        id: 'q-1',
        kind: 'behavioural',
        difficulty: 'mid',
        prompt: 'Tell me about a time you inherited code you did not write and had to change it under time pressure.',
        expectedSignals: ['specific situation', 'how you built understanding', 'the change you made', 'the outcome'],
      },
      {
        id: 'q-2',
        kind: 'technical',
        difficulty: 'mid',
        prompt: 'A page in our app takes six seconds to become interactive. Walk me through how you would find out why.',
        expectedSignals: ['profiling', 'bundle size', 'network waterfall', 'code splitting', 'Core Web Vitals'],
      },
      {
        id: 'q-3',
        kind: 'technical',
        difficulty: 'mid',
        prompt: 'How would you make a custom dropdown component accessible to a keyboard and screen reader user?',
        expectedSignals: ['focus management', 'aria attributes', 'keyboard navigation', 'roving tabindex', 'escape to close'],
      },
      {
        id: 'q-4',
        kind: 'system-design',
        difficulty: 'mid',
        prompt: 'Design the front-end architecture for a dashboard that streams live vitals from thousands of devices.',
        expectedSignals: ['websockets', 'back-pressure', 'virtualisation', 'state management', 'reconnection strategy'],
      },
      {
        id: 'q-5',
        kind: 'technical',
        difficulty: 'mid',
        prompt: 'When would you reach for a state management library instead of React state and context?',
        expectedSignals: ['re-render cost', 'shared state', 'selector granularity', 'server state vs client state'],
      },
    ],
  },
  {
    roleTitle: 'Full-Stack Engineer',
    company: 'Corvid Logistics',
    seniority: 'senior',
    sourceFilename: 'sample-fullstack-engineer.pdf',
    skills: ['Node.js', 'React', 'PostgreSQL', 'Redis', 'Docker', 'AWS', 'REST', 'WebSockets'],
    responsibilities: [
      'Own services that track a quarter of a million parcels in flight.',
      'Design APIs consumed by three internal teams and two external partners.',
      'Keep p99 latency under 200ms as volume grows.',
      'Take part in an on-call rotation and lead incident retrospectives.',
    ],
    benchmarks: {
      technicalAccuracy: 82,
      pacing: 80,
      fillerControl: 82,
      architecturalCompleteness: 85,
      structuralClarity: 80,
    },
    questions: [
      {
        id: 'q-1',
        kind: 'behavioural',
        difficulty: 'senior',
        prompt: 'Tell me about an incident you were on call for. What broke, and what did you change afterwards?',
        expectedSignals: ['what broke', 'how you detected it', 'the mitigation', 'the follow-up fix', 'prevention'],
      },
      {
        id: 'q-2',
        kind: 'technical',
        difficulty: 'senior',
        prompt: 'A client retries a failed parcel-update request and we process it twice. How do you stop that?',
        expectedSignals: ['idempotency key', 'deduplication', 'exactly-once vs at-least-once', 'database constraint'],
      },
      {
        id: 'q-3',
        kind: 'system-design',
        difficulty: 'senior',
        prompt: 'Design the tracking service: parcels emit location events, and customers watch a live map.',
        expectedSignals: ['message queue', 'read replicas', 'caching', 'fan-out', 'load balancer', 'partitioning'],
      },
      {
        id: 'q-4',
        kind: 'technical',
        difficulty: 'senior',
        prompt: 'Our read traffic is fifty times our write traffic and the database is saturating. What do you do?',
        expectedSignals: ['read replicas', 'caching', 'query analysis', 'indexing', 'connection pooling'],
      },
      {
        id: 'q-5',
        kind: 'technical',
        difficulty: 'senior',
        prompt: 'How do you decide between adding to an existing service and standing up a new one?',
        expectedSignals: ['coupling', 'deployment independence', 'data ownership', 'operational cost'],
      },
    ],
  },
];

/**
 * Insert samples only when the store is empty, so a real upload is never
 * shadowed by seed data and restarting with Mongo doesn't duplicate rows.
 * Returns true when something was inserted.
 */
export async function seedIfEmpty() {
  try {
    const existing = await store().jobDescriptions.list(1);
    if (existing.length > 0) return false;

    for (const jd of SAMPLE_JOB_DESCRIPTIONS) {
      await store().jobDescriptions.create({ ...jd, rawText: '', generatedBy: 'seed' });
    }
    return true;
  } catch (err) {
    // Seeding is a convenience, never a reason to fail boot.
    console.warn('[seed] skipped:', err.message);
    return false;
  }
}
