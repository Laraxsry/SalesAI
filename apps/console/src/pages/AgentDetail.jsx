import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@repo/ui';
import { ArrowLeft, Bot, Rocket, Pause, Copy, Check, ExternalLink, AlertCircle, Trash2, MessageSquare, Code, Target } from 'lucide-react';
import { AGENT_INSTRUCTIONS_MAX, REALTIME_VOICES, findAgentRole } from '@repo/contracts';
import { agentsApi } from '../lib/api.js';
import { AVATAR_LABEL, ROLE_ICONS, SCREEN_MODE_LABEL } from '../lib/agentLabels.js';
import { ParticipantPicker } from '../components/ParticipantPicker.jsx';
import { RolePicker } from '../components/RolePicker.jsx';

const STATUS_STYLE = {
    draft: 'text-text-muted bg-surface-raised',
    active: 'text-emerald-400 bg-emerald-500/10',
    paused: 'text-amber-400 bg-amber-500/10',
    archived: 'text-text-muted bg-surface-raised'
};

// Mirrors apps/console/src/pages/Agents.jsx's ARCHETYPES — kept as separate
// local copies (display labels only) to match this codebase's existing
// per-page constant convention (STATUS_LABEL etc. below are the same pattern).
const ARCHETYPE_LABEL = {
    marketing: 'Pazarlama',
    technical: 'Teknik'
};

const STATUS_LABEL = {
    draft: 'Taslak',
    active: 'Aktif',
    paused: 'Duraklatıldı',
    archived: 'Arşivlendi'
};

function CopyButton({ text }) {
    const [copied, setCopied] = useState(false);
    return (
        <button
            type="button"
            onClick={() => {
                navigator.clipboard.writeText(text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
            }}
            className="flex items-center gap-1.5 rounded-[var(--radius-input)] border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-brand/50"
        >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? 'Kopyalandı' : 'Kopyala'}
        </button>
    );
}

/**
 * The agent's category (sales rep, teacher, guide, support or the owner's
 * own). Ready-made categories run on built-in rules; only "Özel" opens the
 * owner's own prompt editor. Both are edited as a draft and saved together.
 */
function RoleSettings({ agent, busy, onSave }) {
    const savedRole = findAgentRole(agent.persona?.role);
    const savedInstructions = agent.persona?.instructions || '';
    const [roleId, setRoleId] = useState(savedRole.id);
    const [instructions, setInstructions] = useState(savedInstructions);
    const isCustom = roleId === 'custom';
    const dirty = roleId !== savedRole.id || (isCustom && instructions !== savedInstructions);

    return (
        <div className="mb-4 rounded-[var(--radius-card)] border border-border bg-surface p-5">
            <div className="mb-3 flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-text">Tür</h3>
                {dirty && (
                    <div className="flex shrink-0 items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                setRoleId(savedRole.id);
                                setInstructions(savedInstructions);
                            }}
                            disabled={busy}
                            className="rounded-[var(--radius-input)] px-2.5 py-1 text-xs font-medium text-text-muted hover:text-text disabled:opacity-50"
                        >
                            Vazgeç
                        </button>
                        <button
                            type="button"
                            onClick={() => onSave(isCustom ? { role: roleId, instructions: instructions.trim() } : { role: roleId })}
                            disabled={busy}
                            className="rounded-[var(--radius-input)] bg-[image:var(--gradient-primary)] px-2.5 py-1 text-xs font-semibold text-white shadow-(--shadow-primary) enabled:hover:bg-[image:var(--gradient-primary-hover)] disabled:opacity-50"
                        >
                            Kaydet
                        </button>
                    </div>
                )}
            </div>

            <RolePicker value={roleId} onChange={setRoleId} disabled={busy} />

            {isCustom && (
                <label className="mt-4 block text-sm">
                    <span className="mb-1.5 flex items-baseline justify-between gap-2 font-medium text-text-muted">
                        Talimatlar (bu agent'a özel prompt)
                        <span className="text-[11px] font-normal">
                            {instructions.length}/{AGENT_INSTRUCTIONS_MAX}
                        </span>
                    </span>
                    <textarea
                        rows={5}
                        maxLength={AGENT_INSTRUCTIONS_MAX}
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        disabled={busy}
                        placeholder="Örn: Sen bir oteli tanıtan karşılama asistanısın. Ziyaretçiye sıcak bir dille odaları ve olanakları anlat, rezervasyon için iletişim bilgisi iste."
                        className="w-full resize-y rounded-[var(--radius-input)] border border-border bg-bg px-3 py-2 text-[13px] leading-relaxed text-text outline-none focus:border-brand"
                    />
                    <span className="mt-1 block text-xs text-text-muted">
                        Agent görüşmede bu talimatlara göre davranır; ziyaretçi bu metni görmez.
                    </span>
                </label>
            )}
        </div>
    );
}

export function AgentDetail() {
    const { id } = useParams();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const { data: agent, isLoading } = useQuery({
        queryKey: ['agent', id],
        queryFn: () => agentsApi.get(id)
    });

    // Inline editor for "how many customers at once" — the only agent field
    // that needs changing after creation for an existing agent to go multi-
    // participant (there's otherwise no edit form on this page).
    const [maxP, setMaxP] = useState('');
    const currentMaxP = agent?.maxParticipants ?? 1;
    const maxPDirty = maxP !== '' && Number(maxP) !== currentMaxP;

    async function saveMaxParticipants() {
        setError('');
        setBusy(true);
        try {
            await agentsApi.update(id, { maxParticipants: Number(maxP) });
            await queryClient.invalidateQueries({ queryKey: ['agent', id] });
            setMaxP('');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    async function saveRole(persona) {
        setError('');
        setBusy(true);
        try {
            await agentsApi.update(id, { persona });
            await queryClient.invalidateQueries({ queryKey: ['agent', id] });
            queryClient.invalidateQueries({ queryKey: ['agents', agent.productId] });
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    async function togglePreCallSurvey() {
        setError('');
        setBusy(true);
        try {
            await agentsApi.update(id, { preCallSurveyEnabled: !agent.preCallSurveyEnabled });
            await queryClient.invalidateQueries({ queryKey: ['agent', id] });
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    async function onDelete() {
        if (!confirm(`"${agent.name}" agent'ını silmek istediğinize emin misiniz? Bu işlem geri alınamaz.`)) return;
        setError('');
        setBusy(true);
        try {
            await agentsApi.remove(id);
            queryClient.invalidateQueries({ queryKey: ['agents', agent.productId] });
            navigate(`/agents?product=${agent.productId}`);
        } catch (err) {
            setError(err.message);
            setBusy(false);
        }
    }

    async function onActivate() {
        setError('');
        setBusy(true);
        try {
            await agentsApi.activate(id);
            queryClient.invalidateQueries({ queryKey: ['agent', id] });
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    async function onPause() {
        setError('');
        setBusy(true);
        try {
            await agentsApi.pause(id);
            queryClient.invalidateQueries({ queryKey: ['agent', id] });
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    if (isLoading) return <p className="text-sm text-text-muted">Yükleniyor…</p>;
    if (!agent) return <p className="text-sm text-red-400">Agent bulunamadı</p>;

    const agentRole = findAgentRole(agent.persona?.role);
    const RoleIcon = ROLE_ICONS[agentRole.id] || Bot;

    return (
        <div>
            <div className="mb-6 flex items-center justify-between">
                <Link
                    to={`/agents?product=${agent.productId}`}
                    className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text"
                >
                    <ArrowLeft size={14} />
                    Agents
                </Link>
                <button
                    onClick={onDelete}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-input)] px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                    <Trash2 size={14} />
                    Agent'ı sil
                </button>
            </div>

            <div className="mb-6 flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand/15 text-brand">
                    <RoleIcon size={20} />
                </span>
                <div>
                    <h1 className="text-2xl font-bold text-text">{agent.name}</h1>
                    <div className="mt-1 flex items-center gap-2">
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[agent.status]}`}>
                            {STATUS_LABEL[agent.status]}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-medium text-brand">
                            <RoleIcon size={12} />
                            {agentRole.label}
                        </span>
                    </div>
                </div>
            </div>

            <RoleSettings
                key={`${agent.persona?.role}:${agent.persona?.instructions}`}
                agent={agent}
                busy={busy}
                onSave={saveRole}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
                    <h3 className="mb-3 text-sm font-semibold text-text">Persona</h3>
                    <dl className="flex flex-col gap-2 text-sm">
                        <div className="flex justify-between gap-4">
                            <dt className="text-text-muted">{agentRole.id === 'sales' ? 'Karakter' : 'Ton'}</dt>
                            <dd className="text-right text-text">
                                {(agentRole.id === 'sales' && ARCHETYPE_LABEL[agent.persona?.archetype]) || agent.persona?.tone}
                            </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                            <dt className="text-text-muted">Dil</dt>
                            <dd className="text-text">{agent.persona?.language?.toUpperCase()}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                            <dt className="text-text-muted">Ses</dt>
                            <dd>
                                <select
                                    value={agent.persona?.voice || 'cedar'}
                                    disabled={busy}
                                    onChange={async (e) => {
                                        const newVoice = e.target.value;
                                        setError('');
                                        setBusy(true);
                                        try {
                                            await agentsApi.update(id, { persona: { voice: newVoice } });
                                            await queryClient.invalidateQueries({ queryKey: ['agent', id] });
                                        } catch (err) {
                                            setError(err.message);
                                        } finally {
                                            setBusy(false);
                                        }
                                    }}
                                    className="h-8 rounded-[var(--radius-input)] border border-border bg-bg px-2 text-xs text-text outline-none focus:border-brand"
                                >
                                    {REALTIME_VOICES.map((v) => (
                                        <option key={v.id} value={v.id}>{v.label}</option>
                                    ))}
                                </select>
                            </dd>
                        </div>
                        {agent.persona?.goals?.length > 0 && (
                            <div className="flex justify-between gap-4">
                                <dt className="text-text-muted">Hedefler</dt>
                                <dd className="text-right text-text">{agent.persona.goals.join(', ')}</dd>
                            </div>
                        )}
                    </dl>
                </div>

                <div className="rounded-[var(--radius-card)] border border-border bg-surface p-5">
                    <h3 className="mb-3 text-sm font-semibold text-text">Yapılandırma</h3>
                    <dl className="flex flex-col gap-2 text-sm">
                        <div className="flex justify-between gap-4">
                            <dt className="text-text-muted">Görünüm</dt>
                            <dd className="text-text">{AVATAR_LABEL[agent.avatarProvider] || agent.avatarProvider}</dd>
                        </div>
                        <div className="flex items-start justify-between gap-4">
                            <dt className="text-text-muted">Ekran</dt>
                            <dd className="flex flex-wrap justify-end gap-1.5">
                                {agent.screenModes?.length ? (
                                    agent.screenModes.map((mode) => (
                                        <span key={mode} className="rounded-full bg-surface-raised px-2.5 py-0.5 text-xs text-text">
                                            {SCREEN_MODE_LABEL[mode] || mode}
                                        </span>
                                    ))
                                ) : (
                                    <span className="text-text">{SCREEN_MODE_LABEL.none}</span>
                                )}
                            </dd>
                        </div>
                        <div className="flex flex-col gap-2 border-t border-border pt-3">
                            <div className="flex items-center justify-between gap-4">
                                <dt className="text-text-muted">Görüşme türü</dt>
                                {maxPDirty && (
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setMaxP('')}
                                            disabled={busy}
                                            className="rounded-[var(--radius-input)] px-2.5 py-1 text-xs font-medium text-text-muted hover:text-text disabled:opacity-50"
                                        >
                                            Vazgeç
                                        </button>
                                        <button
                                            type="button"
                                            onClick={saveMaxParticipants}
                                            disabled={busy}
                                            className="rounded-[var(--radius-input)] bg-[image:var(--gradient-primary)] px-2.5 py-1 text-xs font-semibold text-white shadow-(--shadow-primary) enabled:hover:bg-[image:var(--gradient-primary-hover)] disabled:opacity-50"
                                        >
                                            Kaydet
                                        </button>
                                    </div>
                                )}
                            </div>
                            <dd>
                                <ParticipantPicker value={maxP === '' ? currentMaxP : maxP} onChange={setMaxP} disabled={busy} />
                            </dd>
                        </div>
                        {currentMaxP <= 1 && (
                            <div className="flex items-start justify-between gap-4">
                                <dt className="pt-1 text-text-muted">Ön anket</dt>
                                <dd className="flex flex-col items-end gap-1">
                                    <button
                                        type="button"
                                        onClick={togglePreCallSurvey}
                                        disabled={busy}
                                        className={`rounded-[var(--radius-input)] px-2.5 py-1 text-xs font-semibold disabled:opacity-50 ${
                                            agent.preCallSurveyEnabled
                                                ? 'bg-brand text-on-brand'
                                                : 'border border-border text-text-muted'
                                        }`}
                                    >
                                        {agent.preCallSurveyEnabled ? 'Açık' : 'Kapalı'}
                                    </button>
                                    <span className="text-[13px] text-text-muted">
                                        Birebir görüşmede ziyaretçi kısa anket doldurur
                                    </span>
                                </dd>
                            </div>
                        )}
                    </dl>
                </div>
            </div>

            {error && (
                <div className="mt-4 flex items-center gap-2 rounded-[var(--radius-input)] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-400">
                    <AlertCircle size={16} className="shrink-0" />
                    {error}
                </div>
            )}

            <div className="mt-6 flex gap-3">
                {agent.status !== 'active' && (
                    <Button onClick={onActivate} disabled={busy}>
                        <Rocket size={16} />
                        {busy ? 'Yayına alınıyor…' : 'Aktive et'}
                    </Button>
                )}
                {agent.status === 'active' && (
                    <Button variant="secondary" onClick={onPause} disabled={busy}>
                        <Pause size={16} />
                        {busy ? 'Duraklatılıyor…' : 'Duraklat'}
                    </Button>
                )}
                <Link
                    to={`/agents/${id}/goals`}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-input)] bg-transparent px-4 text-sm font-semibold text-text-muted transition-all hover:bg-surface-raised hover:text-text"
                >
                    <Target size={16} />
                    Hedefler
                </Link>
                <Link
                    to={`/agents/${id}/sessions`}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-input)] bg-transparent px-4 text-sm font-semibold text-text-muted transition-all hover:bg-surface-raised hover:text-text"
                >
                    <MessageSquare size={16} />
                    Oturumlar
                </Link>
                <Link
                    to={`/agents/${id}/embed`}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[var(--radius-input)] bg-transparent px-4 text-sm font-semibold text-text-muted transition-all hover:bg-surface-raised hover:text-text"
                >
                    <Code size={16} />
                    Embed Studio
                </Link>
            </div>

            {agent.shareUrl && (
                <div className="mt-8 rounded-[var(--radius-card)] border border-brand/30 bg-brand/5 p-5">
                    <h3 className="mb-3 text-sm font-semibold text-text">Paylaşım linki</h3>
                    <div className="mb-4 flex items-center gap-2">
                        <a
                            href={agent.shareUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex flex-1 items-center gap-1.5 truncate rounded-[var(--radius-input)] border border-border bg-bg px-3 py-2 text-sm text-brand hover:text-brand-hover"
                        >
                            <ExternalLink size={13} className="shrink-0" />
                            <span className="truncate">{agent.shareUrl}</span>
                        </a>
                        <CopyButton text={agent.shareUrl} />
                    </div>
                </div>
            )}
        </div>
    );
}
