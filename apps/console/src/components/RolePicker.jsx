import { AGENT_ROLES, findAgentRole } from '@repo/contracts';
import { AudioLines } from 'lucide-react';
import { ROLE_ICONS } from '../lib/agentLabels.js';

/**
 * Agent category picker: what job the agent does (sales rep, teacher, guide,
 * support or the owner's own). The selected category's description and its
 * way of speaking are shown under the options.
 */
export function RolePicker({ value, onChange, disabled = false }) {
    const role = findAgentRole(value);

    return (
        <div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {AGENT_ROLES.map((r) => {
                    const Icon = ROLE_ICONS[r.id];
                    const selected = r.id === role.id;
                    return (
                        <button
                            key={r.id}
                            type="button"
                            onClick={() => onChange(r.id)}
                            disabled={disabled}
                            aria-pressed={selected}
                            className={`flex flex-col items-start gap-1.5 rounded-[var(--radius-input)] border px-2.5 py-2.5 text-left text-xs transition-colors disabled:opacity-60 ${
                                selected
                                    ? 'border-brand bg-brand/10 text-text'
                                    : 'border-border bg-bg text-text-muted hover:border-brand/50'
                            }`}
                        >
                            <Icon size={15} className={selected ? 'text-brand' : ''} />
                            <span className="font-semibold leading-tight">{r.label}</span>
                        </button>
                    );
                })}
            </div>
            <p className="mt-2 text-xs text-text-muted">{role.description}</p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-text-muted">
                <AudioLines size={13} className="shrink-0 text-brand" />
                {role.speaking}
            </p>
        </div>
    );
}
