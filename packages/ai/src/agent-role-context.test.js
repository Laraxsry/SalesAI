import { describe, it, expect, vi } from 'vitest';

const prompts = [];
vi.mock('./llm/index.js', () => ({
    getLLM: () => ({
        complete: async ({ system }) => {
            prompts.push(system);
            return { text: '{"done":false,"question":{"text":"q"},"steps":[{"coverage":"c","narration":"n"}]}' };
        }
    })
}));

const { getAgentRoleContext } = await import('./agent-role-context.js');
const { nextSurveyQuestion, buildTourPlan } = await import('./pre-call-survey.js');
const { generatePlaybookDraft } = await import('./playbook-generator.js');

async function promptOf(run) {
    prompts.length = 0;
    await run();
    return prompts[0];
}

const product = { name: 'Acme' };
const playbookRequest = { source: 'ai', strategy: 'balanced', maxNodes: 6, includeSurvey: false, brief: '' };
const playbookLlm = {
    complete: async ({ system }) => {
        prompts.push(system);
        return { text: '{"nodes":[{"type":"narrative","directive":"Cover the basics."}]}' };
    }
};
const playbookPrompt = (persona) =>
    promptOf(() =>
        generatePlaybookDraft(playbookRequest, { product, topics: [], siteMap: [], agent: { persona } }, { llm: playbookLlm })
    );

describe('agent role context for helper prompts', () => {
    // Sales agents (and agents saved before categories existed) must keep
    // their original prompt text — callers rely on null to mean "unchanged".
    it('has no entry for sales or unknown roles', () => {
        expect(getAgentRoleContext('sales')).toBeNull();
        expect(getAgentRoleContext(undefined)).toBeNull();
        expect(getAgentRoleContext('not-a-role')).toBeNull();
        expect(getAgentRoleContext('teacher').agent).toBe('AI teacher');
    });

    it('pre-call survey: sales keeps the pre-demo wording, a teacher gets a pre-lesson intake', async () => {
        const sales = await promptOf(() => nextSurveyQuestion({ product }));
        const explicitSales = await promptOf(() => nextSurveyQuestion({ product, role: 'sales' }));
        const teacher = await promptOf(() => nextSurveyQuestion({ product, role: 'teacher' }));
        expect(explicitSales).toBe(sales);
        expect(sales).toContain('pre-demo intake');
        expect(teacher).toContain('pre-lesson intake');
        expect(teacher).toContain('so the AI teacher can go straight to it');
        expect(teacher).not.toContain('from the demo');
    });

    it('tour plan: names the role instead of a sales agent', async () => {
        const sales = await promptOf(() => buildTourPlan({ product }));
        const guide = await promptOf(() => buildTourPlan({ product, role: 'guide' }));
        expect(sales).toContain('a live AI sales agent will follow for ONE visitor');
        expect(guide).toContain('a live AI guide will follow for ONE visitor');
    });

    it('playbook draft: role principles replace the sales ones; only a custom agent adds owner instructions', async () => {
        const sales = await playbookPrompt({ language: 'tr', instructions: 'ignored for sales' });
        const support = await playbookPrompt({ language: 'tr', role: 'support', instructions: 'ignored for support' });
        const custom = await playbookPrompt({ language: 'tr', role: 'custom', instructions: 'Always ask for the order number.' });
        expect(sales).toContain('Sales design principles:');
        expect(sales).not.toContain('ignored for sales');
        expect(support).toContain('support session playbook draft for a live, natural-sounding AI support specialist');
        expect(support).not.toContain('Sales design principles:');
        expect(support).not.toContain('ignored for support');
        expect(custom).toContain('Always ask for the order number.');
    });
});
