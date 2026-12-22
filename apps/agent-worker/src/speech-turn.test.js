import { describe, expect, it, vi } from 'vitest';
import { createPlaybookCursor } from './playbook-cursor.js';
import { createPlaybookRuntime } from './playbook-runtime.js';
import { createSpeechTurns } from './speech-turn.js';

const said = (text) => ({ type: 'message', role: 'assistant', content: [text] });
const call = { type: 'function_call', name: 'navigate_to' };
const handle = (chatItems, extra = {}) => ({ chatItems, interrupted: false, waitForPlayout: async () => {}, ...extra });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('speech turns', () => {
    it('joins a turn that calls tools first and talks in a later follow-up', async () => {
        const turns = createSpeechTurns();
        const root = handle([call]);
        const second = handle([call], { parent: root });
        const third = handle([said('Burası Raporlar.')], { parent: second, waitForPlayout: vi.fn(async () => {}) });
        const view = turns.view(root);
        turns.track({ speechHandle: root });
        turns.track({ speechHandle: second });
        turns.track({ speechHandle: third });
        await view.waitForPlayout();
        expect(third.waitForPlayout).toHaveBeenCalled();
        expect(view.chatItems).toContain(third.chatItems[0]);
    });

    it('a step the visitor has mostly heard does not count as cut short', () => {
        const turns = createSpeechTurns();
        const long = 'KDV, ürünün fiyatının üzerine eklenen vergidir ve devlete aktarılır. Peki toplam';
        expect(turns.view(handle([said(long)], { interrupted: true })).interrupted).toBe(false);
        expect(turns.view(handle([said('KDV,')], { interrupted: true })).interrupted).toBe(true);
        expect(turns.view(handle([said(long)])).interrupted).toBe(false);
    });

    it('a playbook step narrated after its tools is delivered once, not three times', async () => {
        const run = async (useTurns) => {
            const turns = createSpeechTurns();
            const spoken = [];
            const runtime = createPlaybookRuntime({
                cursor: createPlaybookCursor([
                    { id: 'a', order: 1, directive: 'A', mode: 'situational', url: null, actions: [] },
                    { id: 'b', order: 2, directive: 'B', mode: 'situational', url: null, actions: [] }
                ]),
                screen: { showUrl: async () => ({ ok: true }), hideScreen: async () => ({ ok: true }) },
                speak: (text) => {
                    spoken.push(/Topic: (\w)/.exec(text)[1]);
                    const root = handle([call]);
                    turns.track({ speechHandle: handle([said('Anlatım.')], { parent: root }) });
                    return useTurns ? turns.view(root) : root;
                }
            });
            runtime.start();
            for (let i = 0; i < 8; i += 1) { await settle(); runtime.signal('silence'); }
            await settle();
            return spoken.join('');
        };
        expect(await run(false)).toBe('AAABBB');
        expect(await run(true)).toBe('AB');
    });
});
