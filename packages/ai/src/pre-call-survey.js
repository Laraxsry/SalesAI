import { getLLM } from './llm/index.js';
import { languageName } from '@repo/utils';
import { getAgentRoleContext } from './agent-role-context.js';

/**
 * Pre-call adaptive survey (Görev #7). Before a 1-on-1 demo starts, the visitor
 * answers a few AI-generated questions; the answers produce a per-visitor tour
 * plan the agent follows.
 *
 * Two LLM passes, both `gpt-4o-mini`, both non-fatal (a failure just means the
 * survey is skipped and the call falls back to the normal flow):
 *  1. `nextSurveyQuestion` — given the answers so far, either the next question
 *     or "done" + a structured read of what the visitor wants.
 *  2. `buildTourPlan` — given that intent + the product's topics/site map,
 *     an ordered plan of what to cover, with pre-written narration.
 *
 * `buildTourPlan` MUST respect `canShowScreen`: a voice-only agent's plan
 * carries no page URLs — the sanitizer (`@repo/agent`'s `sanitizeGeneratedPlan`)
 * enforces this too, but the prompt asks for it up front.
 */

const MAX_Q = 7;
const clip = (s, n) => String(s || '').slice(0, n);

function answersBlock(answers) {
    if (!answers.length) return '(no answers yet — ask the first question)';
    return answers.map((x, i) => `Q${i + 1}: ${x.q}\nA${i + 1}: ${x.a}`).join('\n\n');
}

/**
 * @param {object} input
 * @param {{name:string,description?:string}} input.product
 * @param {string[]} input.topicTitles   knowledge topic titles (the "main themes")
 * @param {Array<{url:string,title?:string}>} input.siteMap
 * @param {Array<{q:string,a:string}>} input.answers
 * @param {boolean} input.canShowScreen
 * @param {string} [input.language]
 * @param {string} [input.role]   agent category (persona.role); non-sales roles get their own wording
 * @returns {Promise<{done:false,question:{text:string,options:string[],allowFreeText:boolean}}|{done:true,intent:object}>}
 */
export async function nextSurveyQuestion({
    product,
    topicTitles = [],
    siteMap = [],
    answers = [],
    canShowScreen = false,
    language = 'the visitor\'s language',
    role
}) {
    // null for sales: the original pre-demo wording below is kept verbatim.
    const roleCtx = getAgentRoleContext(role);
    // Hard stop — the loop never exceeds MAX_Q regardless of the model.
    const forceDone = answers.length >= MAX_Q;
    // Raw ISO codes ("tr") are a weak signal for a text-completion model —
    // spelled out ("Turkish") steers it far more reliably. See languageName's
    // own doc comment; persona.js already does this for the live conversation,
    // this call used to skip it and silently drifted to English.
    const languageDisplay = languageName(language);

    const llm = getLLM(undefined, { timeoutMs: 25_000 });
    const sys = `You run a SHORT ${roleCtx ? `pre-${roleCtx.session}` : 'pre-demo'} intake for "${product.name}"${
        product.description ? ` (${clip(product.description, 300)})` : ''
    }. Goal: in at most ${MAX_Q} questions — ideally 3-4 — find out ${
        roleCtx ? `${roleCtx.intake}, so the ${roleCtx.agent}` : 'what THIS visitor actually wants from the demo, so the agent'
    } can go straight to it.

Rules:
- One question at a time. The FIRST question must name something concrete about THIS product — one of its themes below, or what it does — not a generic opener like "what are you hoping to get out of this?" that could apply to any product. Still broad enough to not presuppose their use case (e.g. "Are you looking at ${product.name} mainly for [theme A] or [theme B]?" using real themes from below).
- Each next question follows from the visitor's last answer — drill into their situation, role, use case, what they use today, their priority.
- Offer 2-5 concrete multiple-choice options when it helps them answer fast; still allow free text. The options belong ONLY in the \`options\` array — never restate them inside \`text\` (no "(Options: A, B, C)" or "(Seçenekler: A, B, C)" tacked onto the question itself, in any language). \`text\` is just the question sentence, nothing else.
- STOP as soon as you can describe what they want with confidence. Do not pad to ${MAX_Q}.
- Questions and options must be written in ${languageDisplay}, even though these rules are in English. Keep them short.

Product themes: ${topicTitles.slice(0, 20).join(', ') || '(none)'}.
${canShowScreen ? `Pages available to demo: ${siteMap.slice(0, 25).map((p) => p.title || p.url).join(', ')}.` : 'This agent is voice-only (no screen sharing).'}

Respond ONLY with valid JSON, no markdown:
- to ask another question: {"done": false, "question": {"text": "...", "options": ["...", "..."], "allowFreeText": true}}
- when you understand enough: {"done": true, "intent": {"summary": "one sentence on what they want", "role": "...", "goal": "...", "painPoints": ["..."], "priorities": ["..."]}}`;

    const user = forceDone
        ? `Answers so far:\n${answersBlock(answers)}\n\nYou have reached the question limit. Return {"done": true, "intent": {...}} now.`
        : `Answers so far:\n${answersBlock(answers)}\n\nReturn the next question, or done+intent if you understand enough.`;

    try {
        const res = await llm.complete({ model: 'gpt-4o-mini', system: sys, messages: [{ role: 'user', content: user }] });
        const parsed = JSON.parse(res.text);
        if (forceDone || parsed?.done) {
            return { done: true, intent: parsed?.intent && typeof parsed.intent === 'object' ? parsed.intent : { summary: '' } };
        }
        const q = parsed?.question || {};
        return {
            done: false,
            question: {
                text: clip(q.text, 400),
                options: Array.isArray(q.options) ? q.options.slice(0, 5).map((o) => clip(o, 120)) : [],
                allowFreeText: q.allowFreeText !== false
            }
        };
    } catch (err) {
        // Non-fatal: end the survey, let the call proceed with whatever we have.
        console.warn('[pre-call-survey] nextSurveyQuestion failed (survey skipped):', err?.message || err);
        return { done: true, intent: { summary: '' } };
    }
}

/**
 * @param {object} input
 * @param {{name:string,description?:string}} input.product
 * @param {Array<{title:string,body?:string}>} input.topics
 * @param {Array<{url:string,title?:string}>} input.siteMap
 * @param {object} input.intent
 * @param {boolean} input.canShowScreen
 * @param {string} [input.language]
 * @param {string} [input.role]   agent category (persona.role); non-sales roles get their own wording
 * @returns {Promise<{screenMode:string,steps:Array<{url?:string,coverage:string,narration:string}>}|null>}
 */
export async function buildTourPlan({
    product,
    topics = [],
    siteMap = [],
    intent = {},
    canShowScreen = false,
    language = 'the visitor\'s language',
    role
}) {
    const roleCtx = getAgentRoleContext(role);
    const llm = getLLM(undefined, { timeoutMs: 45_000 });
    const languageDisplay = languageName(language);
    const themeLines = topics
        .slice(0, 25)
        .map((t) => `- ${t.title}${t.body ? `: ${clip(t.body, 240)}` : ''}`)
        .join('\n');
    const pageLines = canShowScreen
        ? siteMap
              .slice(0, 30)
              .map((p) => `- ${p.url}${p.title ? ` (${p.title})` : ''}${p.snippet ? `: ${p.snippet}` : ''}`)
              .join('\n')
        : '';

    const sys = `You build the plan a live ${roleCtx ? roleCtx.agent : 'AI sales agent'} will follow for ONE ${roleCtx ? roleCtx.visitor : 'visitor'} of "${product.name}", based on what they told you they want. Output an ordered list of 3-6 steps.

Each step:
- "coverage": what this step is about (a few words, for the agent's own reference).
- "narration": the actual words the agent will say for this step, ALREADY WRITTEN, in ${languageDisplay} (even though these instructions are in English) — natural, fluent ${languageDisplay} throughout, no mixed-language sentences. 1-4 sentences. Dense and specific to THIS visitor's goal — no filler, no "let me set the stage", no agenda talk. Lead with the point. Write it as a finished thought the agent just says, never as the agent narrating its own plan or process — forbidden, exactly this shape: "bunu sizin akışınıza göre düşünelim", "en net faydaya bağlayacağım", "let's think about this together", "I'll connect this to the clearest benefit". If you cannot yet say something concrete and specific, write a real fact about the product instead of a vague transition sentence — never paper over "I don't have a specific point here" with process-talk.
${canShowScreen
        ? '- "url": the page to show for this step, chosen ONLY from the "Pages available" list below (exact string), and ONLY when that page\'s own snippet genuinely relates to what this step is about — the URL slug or title sounding relevant is not enough, the snippet text must actually back it up. Omit "url" for a pure-talk step, including when nothing in the list is a real content match — talking without a matching screen is better than showing a page whose real content contradicts what you are saying.'
        : '- Do NOT include "url" on any step — this agent cannot share a screen.'}

Step 1's narration opens the call: a brief, warm greeting word first (in ${languageDisplay}), then in the same breath acknowledge what they told you they want, then straight into the first substantive point — no generic "welcome to a demo of X" pitch, but do not skip the greeting itself either; the visitor has heard nothing yet.

Order the steps to get to what they care about fastest. Skip anything that does not serve this specific visitor.

Product themes:
${themeLines || '(none)'}
${canShowScreen ? `\nPages available:\n${pageLines}` : ''}

Visitor intent: ${JSON.stringify(intent)}

Respond ONLY with valid JSON, no markdown: {"steps": [{"coverage": "...", "narration": "...", "url": "..."}]}`;

    try {
        const res = await llm.complete({
            model: 'gpt-4o-mini',
            system: sys,
            messages: [{ role: 'user', content: 'Build the plan.' }]
        });
        const parsed = JSON.parse(res.text);
        if (!Array.isArray(parsed?.steps) || !parsed.steps.length) return null;
        // Shape only — @repo/agent's sanitizeGeneratedPlan does the real
        // enforcement (URL allowlist, voice-only strip, caps).
        return { screenMode: canShowScreen ? 'guided-tour' : 'voice-only', steps: parsed.steps };
    } catch (err) {
        console.warn('[pre-call-survey] buildTourPlan failed (no plan):', err?.message || err);
        return null;
    }
}

export { MAX_Q };
