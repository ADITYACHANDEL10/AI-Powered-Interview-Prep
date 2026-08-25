/**
 * JSON output schemas shared by the hosted providers.
 *
 * Written in the OpenAPI-ish subset that both Gemini's `responseSchema` and
 * OpenAI's `json_schema` response format accept, so one definition drives both.
 * Types are uppercase strings rather than the Gemini SDK's `Type` enum, which
 * keeps this file importable without the optional SDK installed.
 */

const str = (description) => ({ type: 'STRING', description });
const num = (description) => ({ type: 'NUMBER', description });
const arr = (items, description) => ({ type: 'ARRAY', items, description });

export const jobDescriptionSchema = {
  type: 'OBJECT',
  properties: {
    roleTitle: str('The job title, e.g. "Frontend Engineer".'),
    company: str('Hiring company name, or empty string if not stated.'),
    seniority: str('One of: junior, mid, senior, staff.'),
    skills: arr(str(), 'Technical skills named or clearly implied, most important first. Max 14.'),
    responsibilities: arr(str(), 'Concrete responsibilities, one sentence each. Max 8.'),
    questions: arr(
      {
        type: 'OBJECT',
        properties: {
          prompt: str('The interview question, asked in the second person.'),
          kind: str('One of: behavioural, technical, system-design.'),
          difficulty: str('One of: junior, mid, senior.'),
          expectedSignals: arr(
            str(),
            'The 3-5 concepts a strong answer must mention. Short noun phrases, not sentences.',
          ),
        },
        required: ['prompt', 'kind', 'expectedSignals'],
      },
      'Exactly 5 questions, ordered easiest to hardest. Include at least one behavioural and one system-design.',
    ),
  },
  required: ['roleTitle', 'skills', 'responsibilities', 'questions'],
};

export const topologyReviewSchema = {
  type: 'OBJECT',
  properties: {
    verdict: str('One or two sentences an interviewer would actually say about this design.'),
    missingComponents: arr(
      {
        type: 'OBJECT',
        properties: {
          title: str('Short name of what is missing or wrong.'),
          detail: str('Why it matters for this design specifically.'),
          severity: str('One of: critical, major, minor.'),
        },
        required: ['title', 'detail', 'severity'],
      },
      'Gaps beyond the verified defects supplied in the prompt. Do not repeat those verbatim.',
    ),
    followUpQuestions: arr(str(), 'Up to 3 probing questions an interviewer would ask next.'),
    strengths: arr(str(), 'What the candidate got right. Empty array if nothing.'),
  },
  required: ['verdict', 'missingComponents'],
};

export const nextTurnSchema = {
  type: 'OBJECT',
  properties: {
    text: str('What the interviewer says next. One question. No preamble, no restating the answer.'),
    kind: str('One of: behavioural, technical, system-design.'),
    isFollowUp: { type: 'BOOLEAN', description: 'True if this probes the previous answer rather than moving on.' },
    coveredSignals: arr(str(), 'Expected signals the candidate DID address in their last answer.'),
    missedSignals: arr(str(), 'Expected signals the candidate did NOT address.'),
    technicalScore: num('0-100 rating of the last answer\'s technical substance. Omit if there was no answer.'),
  },
  required: ['text', 'kind', 'isFollowUp'],
};

export const sessionSummarySchema = {
  type: 'OBJECT',
  properties: {
    feedbackSummary: str('3-5 sentences of direct, specific feedback. Address the candidate as "you".'),
    technicalScore: num('0-100 for the technical substance of the answers overall.'),
    strengths: arr(str(), '2-4 specific things that worked, quoting the transcript where useful.'),
    improvements: arr(str(), '2-4 specific, actionable changes. No generic advice.'),
  },
  required: ['feedbackSummary', 'technicalScore', 'strengths', 'improvements'],
};
