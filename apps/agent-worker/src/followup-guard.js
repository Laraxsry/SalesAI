/**
 * Detects the SDK's own directive-less auto-follow-up turn — the exact
 * mechanism behind a live-observed bug (md/backend/playbook_session_log.md):
 * after any tool call, `@livekit/agents` (agent_activity.ts:~3987) starts a
 * second speech turn with NO per-response `instructions`, only the base
 * system prompt. When the turn that triggered it called nothing but
 * `advance_step` — a tool whose entire job is bookkeeping, with nothing to
 * say — that follow-up has no topic to draw from and falls back on whatever
 * was last genuinely said, verbatim, node after node.
 *
 * Pure and SDK-agnostic on purpose (same shape as silence-driver.js /
 * tool-metrics.js / session-timeline.js in this directory): takes a plain
 * object shaped like the SDK's `SpeechCreatedEvent`, returns a boolean, never
 * throws. `agent.js` is the only place that touches the real
 * `AgentSessionEventTypes.SpeechCreated` event; this is what decides what to
 * do once it has one.
 *
 * *** WHY THIS MUST STAY THIS NARROW ***
 * The same auto-follow-up mechanism also fires after `search_knowledge` —
 * and THAT follow-up is the actual RAG answer, not noise. Suppressing every
 * `source:'tool_response'` turn would silence the agent's real answers along
 * with the empty ones. The only safe signal is: every tool called in the
 * turn that triggered this follow-up was `advance_step`, and nothing else.
 *
 * @param {{
 *   source?: string,
 *   speechHandle?: { parent?: { chatItems?: Array<{ type: string, name?: string }> } }
 * }} event a SpeechCreatedEvent-shaped object
 * @returns {boolean}
 */
export function isDirectivelessAdvanceStepFollowup(event) {
    if (event?.source !== 'tool_response') return false;
    const calls = event.speechHandle?.parent?.chatItems?.filter((item) => item.type === 'function_call') ?? [];
    return calls.length > 0 && calls.every((call) => call.name === 'advance_step');
}

/** Whether a spoken line ends by asking something (closing quotes allowed). */
export function endsWithQuestion(text) {
    return /\?["'”’»)\s]*$/.test(String(text ?? ''));
}

/** The words of one assistant message item. */
export function spokenText(item) {
    if (typeof item?.textContent === 'string') return item.textContent;
    return (Array.isArray(item?.content) ? item.content : [])
        .map((part) => (typeof part === 'string' ? part : part?.text ?? part?.transcript ?? ''))
        .join('');
}

/**
 * The same SDK auto-follow-up, after a turn that asked the visitor something
 * and also called a tool (marking the thing it asked about, say). The question
 * is already out, so all a follow-up can do is ask it again or answer it for
 * the visitor — reproduced against the live model: "100 liraya yüzde 10 KDV
 * eklenince toplam kaç lira eder?", then one second later "toplam 110 lira
 * olur". Whatever the tool returned stays in the model's context for the next
 * real turn.
 *
 * Only for categories that wait for answers (agent-roles.js) — never applied
 * to the sales agent.
 *
 * @param {object} event a SpeechCreatedEvent-shaped object
 * @returns {boolean}
 */
export function isFollowupAfterQuestion(event) {
    if (event?.source !== 'tool_response') return false;
    const spoken = event.speechHandle?.parent?.chatItems
        ?.filter((item) => item.type === 'message' && item.role === 'assistant') ?? [];
    return spoken.length > 0 && endsWithQuestion(spokenText(spoken[spoken.length - 1]));
}
