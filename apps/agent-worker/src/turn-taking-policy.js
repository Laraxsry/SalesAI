import { endsWithQuestion } from './followup-guard.js';

/** How long a visitor gets to answer a question before anything else happens. */
const ANSWER_WAIT_MS = 15_000;
/** Breath between two playbook steps — the sales walkthrough runs on ~500ms,
 *  which is too tight for someone who is meant to follow along or reply. */
const STEP_GAP_MS = 1_200;

// The visitor is wrapping up: whatever we answer to this is the last word, so
// no self-driven turn may follow it.
const CLOSING = /teşekkür|sağ ?ol|bu kadar|yeterli|görüşürüz|hoşça ?kal|iyi günler|\b(?:thanks?|thank you|bye|goodbye|that'?s (?:all|it))\b/iu;

/**
 * Turn-taking for the agent categories that talk WITH the visitor (every
 * non-sales one — see packages/agent/src/agent-roles.js). Same interface as
 * `createConversationIdlePolicy`, which the sales agent keeps using as is.
 *
 * What it guarantees:
 *   - a spoken question is noticed from its text, so the model never has to
 *     call a tool for it (that tool call is what made it repeat itself);
 *   - a question is followed by quiet: the visitor gets ANSWER_WAIT_MS, then
 *     at most one short "take your time" line, never the question again;
 *   - after a statement the agent carries on by itself a limited number of
 *     times, so a lesson or a walkthrough does not stall — nor run forever;
 *   - a playbook never gets stuck on an unanswered question: it moves on.
 *
 * @param {{ carryOnAfterMs: number, maxCarryOns: number }} pacing
 */
export function createTurnTakingPolicy({ carryOnAfterMs, maxCarryOns }) {
    let awaitingAnswer = false;
    let waitingLineSent = false;
    let carryOns = 0;
    let closing = false;
    let presentationDone = false;

    const canCarryOn = () => !closing && !presentationDone && carryOns < maxCarryOns;

    return {
        onQuestionAsked() {
            awaitingAnswer = true;
        },
        /** @param {string} [text] what the visitor said, when known */
        onVisitorTurn(text = '') {
            awaitingAnswer = false;
            waitingLineSent = false;
            carryOns = 0;
            closing = CLOSING.test(String(text)) && !endsWithQuestion(text);
        },
        /** The playbook is over: from here on the visitor leads. */
        onPresentationCompleted() {
            presentationDone = true;
        },
        onAssistantUtterance(text) {
            // Our own "take your time" line must not count as a new turn.
            if (!waitingLineSent) awaitingAnswer = endsWithQuestion(text);
            return awaitingAnswer;
        },
        /** The quiet window to arm next. */
        idleMs({ presentationActive = false } = {}) {
            if (awaitingAnswer) return ANSWER_WAIT_MS;
            if (presentationActive) return STEP_GAP_MS;
            return canCarryOn() ? carryOnAfterMs : Math.max(carryOnAfterMs, ANSWER_WAIT_MS);
        },
        decide({ presentationActive = false } = {}) {
            if (presentationActive) {
                awaitingAnswer = false;
                return 'advance_presentation';
            }
            if (waitingLineSent || closing) return 'wait';
            if (!awaitingAnswer && canCarryOn()) {
                carryOns += 1;
                return 'carry_on';
            }
            waitingLineSent = true;
            return 'check_in';
        },
        get awaitingAnswer() { return awaitingAnswer; }
    };
}
