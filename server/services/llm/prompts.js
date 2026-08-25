import { formatReportForPrompt } from '../topologyRules.js';
import { formatFillers } from '../../../shared/deliveryScoring.js';

/**
 * Prompt construction, kept apart from transport.
 *
 * The consistent trick across all four prompts: hand the model the numbers and
 * the verified findings, and ask it only for judgement and prose. It is never
 * asked to compute WPM, count filler words, or discover that a load balancer is
 * a single point of failure — those are already known, and models are
 * unreliable at exactly that kind of arithmetic and graph reasoning.
 */

const INTERVIEWER_PERSONA = `You are a senior engineer conducting a technical interview. You are direct, warm, and you probe.
Rules you never break:
- Ask exactly one question per turn.
- Never praise an answer you have not tested.
- If an answer is vague, ask for the specific thing that is missing, not "can you elaborate".
- Never restate the candidate's answer back to them.
- No filler openers ("Great question!", "Thanks for sharing").
- Keep every question under 45 words.`;

const truncate = (text, limit) => {
  const source = String(text || '');
  return source.length <= limit ? source : `${source.slice(0, limit)}\n…[truncated]`;
};

export function jobDescriptionPrompt({ text, filename }) {
  return `Extract a structured interview brief from this job description.

${filename ? `Source file: ${filename}\n` : ''}
Rules:
- "skills" must be technologies and competencies actually present in the text. Do not add fashionable extras.
- "expectedSignals" are the concepts a strong answer must touch. They are used to score answers automatically, so they must be short, checkable noun phrases ("read replicas", "code splitting", "idempotency"), never sentences.
- Questions must be answerable out loud in 2-3 minutes.
- Ordered easiest to hardest.

JOB DESCRIPTION
---
${truncate(text, 12000)}
---`;
}

export function topologyReviewPrompt({ topology, ruleReport, roleTitle }) {
  const nodes = (topology?.nodes || []).map((n) => ({
    id: n.id,
    kind: n.data?.kind || n.type,
    label: n.data?.label,
    variant: n.data?.variant,
  }));
  const edges = (topology?.edges || []).map((e) => `${e.source} -> ${e.target}`);

  return `Review this system design, drawn by a candidate for a ${roleTitle || 'software engineering'} role.

A static graph analyser has already checked the topology. Its findings are verified facts — do not contradict them, do not re-list them word for word, and do not claim something is present when the inventory says it is absent.

ANALYSER REPORT
${formatReportForPrompt(ruleReport)}

RAW GRAPH
nodes: ${JSON.stringify(nodes)}
edges: ${JSON.stringify(edges)}

Your job is the judgement the analyser cannot make:
- What does this design imply about how the candidate thinks?
- What gaps exist that a rule cannot detect (wrong data model for the access pattern, missing back-pressure, unclear consistency story, cost blowouts)?
- What would you ask next to find the edge of their knowledge?

Be specific to this graph. Generic system design advice is worthless here.`;
}

export function nextTurnPrompt({ roleTitle, skills, history, questionQueue, lastAnswer, delivery, expectedSignals }) {
  const transcript = (history || [])
    .slice(-10)
    .map((entry) => `${entry.sender === 'ai' ? 'INTERVIEWER' : 'CANDIDATE'}: ${entry.text}`)
    .join('\n');

  const deliveryNote = delivery
    ? `Measured delivery on that answer: ${Math.round(delivery.wpm || 0)} wpm, ${delivery.fillerCount || 0} filler words, pitch ${delivery.pitchLabel || 'unknown'}.
Do NOT comment on delivery — it is reported separately. It is context for how confident they sounded, nothing more.`
    : 'No answer recorded yet — open the interview.';

  return `${INTERVIEWER_PERSONA}

Role: ${roleTitle || 'Software Engineer'}
Relevant skills for this role: ${(skills || []).slice(0, 10).join(', ') || 'general software engineering'}

TRANSCRIPT SO FAR
${transcript || '(empty)'}

CANDIDATE'S LAST ANSWER
${lastAnswer ? truncate(lastAnswer, 3000) : '(none)'}

${deliveryNote}

Signals a strong answer to the current question should have covered: ${(expectedSignals || []).join(', ') || 'n/a'}

Questions still unasked (use one of these if you are moving on, adapting the wording to what has already been said):
${(questionQueue || []).map((q, i) => `${i + 1}. ${q.prompt}`).join('\n') || '(none left — probe deeper on what was said instead)'}

Decide: probe the last answer, or move on. Probe if signals were missed or the answer was vague. Move on if it was substantive.`;
}

export function sessionSummaryPrompt({ roleTitle, transcript, metrics, topologyReview }) {
  const body = (transcript || [])
    .map((entry) => `${entry.sender === 'ai' ? 'INTERVIEWER' : 'CANDIDATE'}: ${entry.text}`)
    .join('\n');

  const fillerDetail = formatFillers(metrics?.topFillers ?? metrics?.fillerWordsMap);

  return `Write the debrief for this practice interview for a ${roleTitle || 'software engineering'} role.

MEASURED DELIVERY (already computed — cite these numbers, never recompute them)
- Speaking pace: ${Math.round(metrics?.wpm || 0)} wpm
- Filler words: ${metrics?.fillerWordCount || 0}${fillerDetail ? ` (most frequent: ${fillerDetail})` : ''}
- Pitch variation: ${metrics?.pitchLabel || 'not measured'}
- Structural clarity: ${metrics?.structuralClarityScore ?? 'n/a'}/100
${topologyReview ? `- System design: ${topologyReview.score}/100. ${topologyReview.summary}` : ''}

TRANSCRIPT
${truncate(body, 14000) || '(no answers recorded)'}

Judge the CONTENT of the answers. Delivery numbers are shown to the candidate separately, so mention them only where they changed how an answer landed.
Quote the candidate's own words when pointing at something. Every improvement must be something they could do differently in their next attempt tomorrow.`;
}
