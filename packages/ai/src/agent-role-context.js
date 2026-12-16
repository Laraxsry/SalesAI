/**
 * Wording for the helper prompts (post-call analysis, pre-call survey, tour
 * plan, playbook draft) when an agent is not a sales rep. `persona.role`
 * picks the entry; labels live in @repo/contracts (AGENT_ROLES) and the live
 * conversation prompt in @repo/agent's agent-roles.js.
 *
 * 'sales' has no entry on purpose: callers keep their original sales prompt
 * text verbatim for it, so sales agents (and every agent saved before
 * categories existed) get exactly the prompts they always did.
 *
 *   agent      — what the agent is, as a noun phrase ("AI teacher")
 *   session    — what one call is ("lesson")
 *   visitor    — who the agent talks to ("learner")
 *   intake     — what the pre-call survey should find out
 *   analyst    — opening line of the post-call analyst prompt
 *   concerns   — what the analysis' "objections" list holds for this role
 *   nextStep   — what the analysis' "nextStep" is for this role
 *   playbook   — what a playbook draft is for, and how to design one
 */
export const AGENT_ROLE_CONTEXT = {
    teacher: {
        agent: 'AI teacher',
        session: 'lesson',
        visitor: 'learner',
        intake: 'what THIS learner already knows about the topic and what they want to learn or be able to do',
        analyst: 'You are an expert tutoring-session analyst.',
        concerns: 'points where the learner was confused, struggled or got something wrong',
        nextStep: 'what the learner should study or practice next',
        playbook: [
            'Start from what the learner already knows; build up one small step at a time.',
            'Pair every new idea with a concrete example, then a short check-for-understanding question.',
            'End with a brief recap of what was learned and what to practice next.'
        ]
    },
    guide: {
        agent: 'AI guide',
        session: 'guided visit',
        visitor: 'visitor',
        intake: 'what THIS visitor is looking for on the site and what they want to get done',
        analyst: 'You are an expert analyst of guided website visits.',
        concerns: 'places where the visitor got lost, could not find something or hesitated',
        nextStep: 'what would help this visitor next (a page, a resource, or a follow-up from the team)',
        playbook: [
            'Start from what the visitor is looking for and take them there by the shortest route.',
            'At each stop, explain plainly what they are looking at and where to go next.',
            'No sales pressure; close by pointing to related places they may want next.'
        ]
    },
    support: {
        agent: 'AI support specialist',
        session: 'support session',
        visitor: 'customer',
        intake: 'what problem THIS customer has, where it happens and what they already tried',
        analyst: 'You are an expert customer-support conversation analyst.',
        concerns: 'problems or frustrations the customer raised',
        nextStep: 'the recommended follow-up for the support team (resolved, needs a fix, needs a callback, etc.)',
        playbook: [
            'Pin down the exact problem first with one or two short questions.',
            'Walk through the fix step by step, checking after each step whether it worked.',
            'If it cannot be solved from known information, collect contact details for a team follow-up.'
        ]
    },
    custom: {
        agent: 'AI assistant',
        session: 'session',
        visitor: 'visitor',
        intake: 'what THIS visitor wants to get out of the session',
        analyst: 'You are an expert conversation analyst.',
        concerns: 'concerns, confusion or friction the visitor raised',
        nextStep: 'the recommended follow-up action for the team',
        playbook: [
            "Start from the visitor's situation and what they came for.",
            'Cover only what serves that, in a natural order, one idea per step.',
            'Close with a clear takeaway.'
        ]
    }
};

/**
 * The helper-prompt wording for a role, or null for 'sales' / unknown values
 * (callers then keep their original sales prompt text).
 * @param {string} [role]
 */
export function getAgentRoleContext(role) {
    return AGENT_ROLE_CONTEXT[role] || null;
}
