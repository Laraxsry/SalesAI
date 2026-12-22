import { describe, expect, it } from 'vitest';
import { AGENT_ROLE_PROMPTS } from '@repo/agent';
import { createTurnTakingPolicy } from './turn-taking-policy.js';

const pacing = { carryOnAfterMs: 6000, maxCarryOns: 1 };

describe('turn-taking policy', () => {
    it('gives the visitor 15 seconds to answer, then one waiting line, then stays quiet', () => {
        const policy = createTurnTakingPolicy(pacing);
        policy.onAssistantUtterance('Toplam kaç lira eder?');
        expect(policy.awaitingAnswer).toBe(true);
        expect(policy.idleMs()).toBe(15_000);
        expect(policy.decide()).toBe('check_in');
        // The waiting line itself must not open a new round.
        policy.onAssistantUtterance('Acele etmeyin, hazır olduğunuzda sizi dinliyorum.');
        expect(policy.decide()).toBe('wait');
        expect(policy.decide()).toBe('wait');
    });

    it('carries on after a statement a limited number of times, and again after a visitor turn', () => {
        const policy = createTurnTakingPolicy(pacing);
        policy.onAssistantUtterance('KDV fiyata eklenir.');
        expect(policy.idleMs()).toBe(6000);
        expect(policy.decide()).toBe('carry_on');
        policy.onAssistantUtterance('Oranı satırda seçilir.');
        expect(policy.idleMs()).toBe(15_000);
        expect(policy.decide()).toBe('check_in');
        expect(policy.decide()).toBe('wait');
        policy.onVisitorTurn('Peki raporlar?');
        policy.onAssistantUtterance('Raporlar üst menüde.');
        expect(policy.decide()).toBe('carry_on');
    });

    it('lets a goodbye be the last word, but not a question that starts with thanks', () => {
        const policy = createTurnTakingPolicy(pacing);
        policy.onVisitorTurn('Teşekkürler, bu kadar yeterli.');
        policy.onAssistantUtterance('Rica ederim, iyi çalışmalar.');
        expect(policy.decide()).toBe('wait');
        policy.onVisitorTurn('Teşekkürler, peki fiyatlar nerede?');
        policy.onAssistantUtterance('Fiyatlar üst menüde.');
        expect(policy.decide()).toBe('carry_on');
    });

    it('waits for an answer inside a playbook, then moves on instead of asking again', () => {
        const policy = createTurnTakingPolicy(pacing);
        const presentationActive = true;
        policy.onAssistantUtterance('Fatura açık.');
        expect(policy.idleMs({ presentationActive })).toBeLessThan(2000);
        policy.onAssistantUtterance('Hiç fatura kestiniz mi?');
        expect(policy.idleMs({ presentationActive })).toBe(15_000);
        expect(policy.decide({ presentationActive })).toBe('advance_presentation');
        expect(policy.awaitingAnswer).toBe(false);
    });

    it('leaves the lead to the visitor once the playbook is over', () => {
        const policy = createTurnTakingPolicy(pacing);
        policy.onPresentationCompleted();
        policy.onVisitorTurn('Bir şey soracağım.');
        policy.onAssistantUtterance('Buyurun.');
        expect(policy.decide()).toBe('check_in');
    });

    it('every category has pacing, and one that carries on says how', () => {
        for (const role of Object.values(AGENT_ROLE_PROMPTS)) {
            expect(role.pacing.carryOnAfterMs).toBeGreaterThanOrEqual(5000);
            expect(role.pacing.maxCarryOns === 0 || Boolean(role.carryOn)).toBe(true);
            expect(role.opening && role.greeter && role.questions).toBeTruthy();
        }
    });
});
