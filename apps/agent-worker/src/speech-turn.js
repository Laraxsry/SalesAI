import { spokenText } from './followup-guard.js';

/** An interrupted step counts as cut short only if less than this was heard. */
const HEARD_ENOUGH_CHARS = 60;

/**
 * Lets the playbook see a whole turn instead of its first speech handle.
 *
 * The SDK puts everything after a tool call into a new handle whose `parent`
 * is the previous one. An agent that opens the page first and talks second
 * therefore says nothing in the handle `generateReply()` returned, and the
 * playbook runtime — which reads that handle to decide whether a step was
 * narrated — took such a step for empty and delivered it again, up to three
 * times in a row (reproduced against the live model).
 *
 * Used for the categories that work screen-first (agent-roles.js); the sales
 * agent keeps passing the raw handle.
 */
export function createSpeechTurns() {
    /** @type {WeakMap<object, object[]>} root handle -> its follow-up handles */
    const followups = new WeakMap();
    const rootOf = (handle) => {
        let root = handle;
        while (root.parent) root = root.parent;
        return root;
    };

    return {
        /** Feed every SpeechCreated event. */
        track(event) {
            const handle = event?.speechHandle;
            if (!handle?.parent) return;
            const root = rootOf(handle);
            followups.set(root, [...(followups.get(root) ?? []), handle]);
        },
        /** The SpeechHandleLike the playbook runtime works with. */
        view(handle) {
            const all = () => [handle, ...(followups.get(handle) ?? [])];
            const items = () => all().flatMap((part) => part.chatItems ?? []);
            return {
                get chatItems() { return items(); },
                // The visitor cut in, usually to answer early. Once they have
                // heard the step, delivering it again is pure repetition.
                get interrupted() {
                    const heard = items()
                        .filter((item) => item.type === 'message' && item.role === 'assistant')
                        .map(spokenText).join(' ').trim();
                    return handle.interrupted && heard.length < HEARD_ENOUGH_CHARS;
                },
                async waitForPlayout() {
                    // A follow-up is created before its parent finishes, so
                    // the list is complete once its last member is done.
                    for (let i = 0; i < all().length; i += 1) await all()[i].waitForPlayout();
                }
            };
        }
    };
}
