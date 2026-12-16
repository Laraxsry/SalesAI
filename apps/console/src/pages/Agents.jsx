import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AgentConfigInput, AGENT_INSTRUCTIONS_MAX, AGENT_ROLES, REALTIME_VOICES, findAgentRole } from '@repo/contracts';
import { Button, Input } from '@repo/ui';
import { Plus, Bot, X, AlertCircle } from 'lucide-react';
import { productsApi, agentsApi } from '../lib/api.js';
import { useAuthStore } from '../store/auth.js';
import { productSelectionKey, rememberSelection, resolveRememberedSelection } from '../lib/selectionMemory.js';
import { AVATAR_LABEL, ROLE_ICONS, SCREEN_MODE_LABEL } from '../lib/agentLabels.js';
import { ParticipantPicker } from '../components/ParticipantPicker.jsx';
import { RolePicker } from '../components/RolePicker.jsx';

const STATUS_STYLE = {
    draft: 'text-text-muted bg-surface-raised',
    active: 'text-emerald-400 bg-emerald-500/10',
    paused: 'text-amber-400 bg-amber-500/10',
    archived: 'text-text-muted bg-surface-raised'
};

const STATUS_LABEL = {
    draft: 'Taslak',
    active: 'Aktif',
    paused: 'Duraklatıldı',
    archived: 'Arşivlendi'
};

const AVATAR_PROVIDERS = ['voice-only', 'tavus', 'simli', 'heygen', 'did'].map((value) => ({ value, label: AVATAR_LABEL[value] }));

const SCREEN_MODES = ['guided-tour', 'customer-share'].map((value) => ({ value, label: SCREEN_MODE_LABEL[value] }));

const LANGUAGES = [
    { value: 'tr', label: 'Türkçe' },
    { value: 'en', label: 'English' }
];

// Kept in sync by hand with packages/agent/src/persona-archetypes.js's keys —
// that file owns the actual behavior rules, this is only display copy.
// 'custom' isn't a real archetype block (persona.js's renderArchetype()
// returns '' for it) — it's the escape hatch that reveals the free-text
// Tone input below, preserving today's exact hand-written-tone behavior.
const ARCHETYPES = [
    { value: 'marketing', label: 'Pazarlama', description: 'İkna edici, hikaye anlatan, fayda odaklı bir satış sesi.' },
    { value: 'technical', label: 'Teknik', description: 'Net, kanıta dayalı, mühendis diliyle konuşan bir satış sesi.' },
    { value: 'custom', label: 'Custom', description: 'Kendi ton tanımını yaz (serbest metin).' }
];

// New agents start as sales reps — the original behavior; picking another
// category swaps in that category's defaults (see NewAgentModal.selectRole).
const SALES_ROLE = findAgentRole('sales');

/** Form values use a flat tone/language/goalsText shape; this reshapes + validates against the real API contract. */
function buildAgentFormSchema(productId) {
    return z.preprocess((data) => {
        const goals = typeof data?.goalsText === 'string'
            ? data.goalsText.split(',').map((g) => g.trim()).filter(Boolean)
            : [];
        return {
            productId,
            name: data?.name,
            persona: {
                tone: data?.tone,
                language: data?.language,
                goals,
                guardrails: [],
                archetype: data?.archetype,
                voice: data?.voice || 'cedar',
                role: data?.role,
                // Only the custom category is driven by the owner's own prompt.
                instructions: data?.role === 'custom' ? data?.instructions?.trim() || '' : ''
            },
            avatarProvider: data?.avatarProvider,
            screenModes: data?.screenModes || [],
            maxParticipants: data?.maxParticipants,
            preCallSurveyEnabled: Boolean(data?.preCallSurveyEnabled)
        };
    }, AgentConfigInput);
}

function NewAgentModal({ productId, onClose, onCreated }) {
    const [error, setError] = useState('');
    const {
        register,
        handleSubmit,
        control,
        watch,
        getValues,
        setValue,
        formState: { errors, isSubmitting }
    } = useForm({
        resolver: zodResolver(buildAgentFormSchema(productId)),
        defaultValues: {
            name: '',
            role: SALES_ROLE.id,
            instructions: '',
            // 'marketing' by default — a curated, tested character out of the
            // box. This is a UI-layer default only; the DB/contract default is
            // 'custom' (safe fallback for agents that predate this field).
            archetype: 'marketing',
            voice: SALES_ROLE.defaultVoice,
            tone: SALES_ROLE.defaultTone,
            language: 'tr',
            goalsText: SALES_ROLE.defaultGoals.join(', '),
            avatarProvider: 'voice-only',
            screenModes: ['guided-tour', 'customer-share'],
            maxParticipants: 1,
            preCallSurveyEnabled: false
        }
    });
    const archetype = watch('archetype');
    const role = findAgentRole(watch('role'));
    const instructions = watch('instructions') || '';

    // Switching category swaps in that category's defaults (voice, tone,
    // goals) — but only for fields the owner hasn't changed themselves yet.
    function selectRole(nextId) {
        const prev = findAgentRole(getValues('role'));
        const next = findAgentRole(nextId);
        const untouched = (field, prevDefault) => {
            const value = String(getValues(field) || '').trim();
            return !value || value === prevDefault;
        };
        if (untouched('goalsText', prev.defaultGoals.join(', '))) setValue('goalsText', next.defaultGoals.join(', '));
        if (untouched('tone', prev.defaultTone)) setValue('tone', next.defaultTone);
        if (untouched('voice', prev.defaultVoice)) setValue('voice', next.defaultVoice);
        setValue('role', next.id);
    }

    async function onSubmit(agent) {
        setError('');
        try {
            const created = await agentsApi.create(agent);
            onCreated(created);
        } catch (err) {
            setError(err.message);
        }
    }

    return (
        <div className="app-scrim fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-(--shadow-float)">
                <div className="mb-6 flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-text">Yeni agent</h2>
                    <button onClick={onClose} aria-label="Kapat" className="text-text-muted hover:text-text">
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleSubmit(onSubmit)}>
                    <div className="mb-4">
                        <span className="mb-1.5 block text-sm font-medium text-text-muted">Tür</span>
                        <RolePicker value={role.id} onChange={selectRole} />
                    </div>

                    <Input
                        id="agent-name"
                        label="Agent adı"
                        placeholder={role.namePlaceholder}
                        error={errors.name?.message}
                        {...register('name')}
                    />

                    {role.id === 'custom' && (
                        <label className="mb-4 block text-sm">
                            <span className="mb-1.5 flex items-baseline justify-between gap-2 font-medium text-text-muted">
                                Talimatlar (bu agent'a özel prompt)
                                <span className="text-[11px] font-normal">
                                    {instructions.length}/{AGENT_INSTRUCTIONS_MAX}
                                </span>
                            </span>
                            <textarea
                                rows={5}
                                maxLength={AGENT_INSTRUCTIONS_MAX}
                                placeholder="Örn: Sen bir oteli tanıtan karşılama asistanısın. Ziyaretçiye sıcak bir dille odaları ve olanakları anlat, rezervasyon için iletişim bilgisi iste."
                                {...register('instructions')}
                                className="w-full resize-y rounded-[var(--radius-input)] border border-border bg-bg px-3 py-2 text-[13px] leading-relaxed text-text outline-none focus:border-brand"
                            />
                            <span className="mt-1 block text-xs text-text-muted">
                                Agent görüşmede bu talimatlara göre davranır; ziyaretçi bu metni görmez.
                            </span>
                            {errors.persona?.instructions?.message && (
                                <span className="mt-1 block text-xs text-red-400">{errors.persona.instructions.message}</span>
                            )}
                        </label>
                    )}

                    {role.id === 'sales' && (
                        <Controller
                            name="archetype"
                            control={control}
                            render={({ field }) => (
                                <div className="mb-4">
                                    <span className="mb-1.5 block text-sm font-medium text-text-muted">Karakter</span>
                                    <div className="grid grid-cols-3 gap-2">
                                        {ARCHETYPES.map((a) => (
                                            <button
                                                key={a.value}
                                                type="button"
                                                onClick={() => field.onChange(a.value)}
                                                title={a.description}
                                                aria-pressed={field.value === a.value}
                                                className={`rounded-[var(--radius-input)] border px-2 py-2 text-left text-xs transition-colors ${
                                                    field.value === a.value
                                                        ? 'border-brand bg-brand/10 text-text'
                                                        : 'border-border bg-bg text-text-muted hover:border-brand/50'
                                                }`}
                                            >
                                                <span className="block font-semibold">{a.label}</span>
                                            </button>
                                        ))}
                                    </div>
                                    <p className="mt-1.5 text-xs text-text-muted">
                                        {ARCHETYPES.find((a) => a.value === field.value)?.description}
                                    </p>
                                </div>
                            )}
                        />
                    )}

                    {(role.id !== 'sales' || archetype === 'custom') && (
                        <Input
                            id="agent-tone"
                            label="Ton"
                            placeholder={role.defaultTone}
                            {...register('tone')}
                        />
                    )}

                    <label className="mb-4 block text-sm">
                        <span className="mb-1.5 block font-medium text-text-muted">Dil</span>
                        <select
                            {...register('language')}
                            className="h-10 w-full rounded-[var(--radius-input)] border border-border bg-bg px-3 text-sm text-text outline-none focus:border-brand"
                        >
                            {LANGUAGES.map((l) => (
                                <option key={l.value} value={l.value}>
                                    {l.label}
                                </option>
                            ))}
                        </select>
                    </label>

                    <Input
                        id="agent-goals"
                        label="Hedefler (virgülle ayır, opsiyonel)"
                        placeholder={role.defaultGoals.join(', ') || 'Örn: Ziyaretçiyi doğru sayfaya yönlendirmek'}
                        {...register('goalsText')}
                    />

                    <Controller
                        name="maxParticipants"
                        control={control}
                        render={({ field }) => (
                            <div className="mb-4">
                                <span className="mb-1.5 block text-sm font-medium text-text-muted">Görüşme türü</span>
                                <ParticipantPicker value={field.value} onChange={field.onChange} />
                                {errors.maxParticipants?.message && (
                                    <span className="mt-1 block text-xs text-red-400">{errors.maxParticipants.message}</span>
                                )}
                            </div>
                        )}
                    />

                    <label className="mb-4 block text-sm">
                        <span className="mb-1.5 block font-medium text-text-muted">Görünüm</span>
                        <select
                            {...register('avatarProvider')}
                            className="h-10 w-full rounded-[var(--radius-input)] border border-border bg-bg px-3 text-sm text-text outline-none focus:border-brand"
                        >
                            {AVATAR_PROVIDERS.map((p) => (
                                <option key={p.value} value={p.value}>
                                    {p.label}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="mb-4 block text-sm">
                        <span className="mb-1.5 block font-medium text-text-muted">Ses</span>
                        <select
                            {...register('voice')}
                            className="h-10 w-full rounded-[var(--radius-input)] border border-border bg-bg px-3 text-sm text-text outline-none focus:border-brand"
                        >
                            {REALTIME_VOICES.map((v) => (
                                <option key={v.id} value={v.id}>
                                    {v.label}
                                </option>
                            ))}
                        </select>
                    </label>

                    <Controller
                        name="screenModes"
                        control={control}
                        render={({ field }) => (
                            <div className="mb-4">
                                <span className="mb-1.5 block text-sm font-medium text-text-muted">Ekran</span>
                                <div className="flex flex-col gap-2">
                                    {SCREEN_MODES.map((m) => (
                                        <label key={m.value} className="flex items-center gap-2 text-sm text-text">
                                            <input
                                                type="checkbox"
                                                checked={field.value.includes(m.value)}
                                                onChange={() =>
                                                    field.onChange(
                                                        field.value.includes(m.value)
                                                            ? field.value.filter((v) => v !== m.value)
                                                            : [...field.value, m.value]
                                                    )
                                                }
                                                className="h-4 w-4 rounded border-border accent-[var(--color-brand)]"
                                            />
                                            {m.label}
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}
                    />

                    {Number(watch('maxParticipants')) <= 1 && (
                        <label className="mb-4 flex items-start gap-2 text-sm text-text">
                            <input
                                type="checkbox"
                                {...register('preCallSurveyEnabled')}
                                className="mt-0.5 h-4 w-4 rounded border-border accent-[var(--color-brand)]"
                            />
                            <span>
                                Görüşmeye ön anketle başla
                                <span className="mt-0.5 block text-xs text-text-muted">
                                    Yalnız birebir görüşmelerde. Ziyaretçi kısa bir yapay zekâ anketi
                                    doldurur, agent ona özel bir tur planı izler.
                                </span>
                            </span>
                        </label>
                    )}

                    {error && (
                        <div className="mb-4 flex items-center gap-2 rounded-[var(--radius-input)] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-400">
                            <AlertCircle size={16} className="shrink-0" />
                            {error}
                        </div>
                    )}

                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={onClose}>
                            Vazgeç
                        </Button>
                        <Button type="submit" disabled={isSubmitting}>
                            {isSubmitting ? 'Oluşturuluyor…' : 'Oluştur'}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}

export function Agents() {
    const workspace = useAuthStore((s) => s.workspace);
    const queryClient = useQueryClient();
    const [searchParams, setSearchParams] = useSearchParams();
    const [showModal, setShowModal] = useState(false);
    const productId = searchParams.get('product');
    // Category filter for the list ('all' or an AGENT_ROLES id).
    const [roleFilter, setRoleFilter] = useState('all');

    const { data: products } = useQuery({
        queryKey: ['products', workspace?.id],
        queryFn: () => productsApi.list(workspace.id),
        enabled: !!workspace?.id
    });

    useEffect(() => {
        const resolved = resolveRememberedSelection({ currentId: productId, items: products, storageKey: productSelectionKey(workspace?.id) });
        if (resolved && resolved !== productId) setSearchParams({ product: resolved }, { replace: true });
    }, [productId, products, setSearchParams, workspace?.id]);

    const { data: agents } = useQuery({
        queryKey: ['agents', productId],
        queryFn: () => agentsApi.list(productId),
        enabled: !!productId
    });

    // How many agents each category has; only categories in use get a filter chip.
    const roleCounts = new Map();
    for (const a of agents || []) {
        const id = findAgentRole(a.persona?.role).id;
        roleCounts.set(id, (roleCounts.get(id) || 0) + 1);
    }
    const activeFilter = roleFilter !== 'all' && roleCounts.has(roleFilter) ? roleFilter : 'all';
    const visibleAgents = (agents || []).filter(
        (a) => activeFilter === 'all' || findAgentRole(a.persona?.role).id === activeFilter
    );
    const filterChip = (active) =>
        `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
            active ? 'border-brand bg-brand/10 text-text' : 'border-border bg-surface text-text-muted hover:border-brand/50 hover:text-text'
        }`;

    function onCreated() {
        setShowModal(false);
        queryClient.invalidateQueries({ queryKey: ['agents', productId] });
    }

    if (products && products.length === 0) {
        return (
            <div>
                <h1 className="text-xl font-semibold text-text">Agents</h1>
                <p className="mt-4 text-sm text-text-muted">
                    Önce bir ürün oluşturmalısın. Overview sayfasından "Yeni ürün" ile başla.
                </p>
            </div>
        );
    }

    return (
        <div>
            <div className="mb-8 flex items-center justify-between">
                <div>
                    <h1 className="text-xl font-semibold text-text">Agents</h1>
                    <p className="mt-1 text-sm text-text-muted">
                        Satış temsilcisi, öğretmen, rehber ya da size özel bir AI agent kurun ve yayına alın.
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    {products && products.length > 1 && (
                        <select
                            value={productId ?? ''}
                            onChange={(e) => {
                                rememberSelection(productSelectionKey(workspace?.id), e.target.value);
                                setSearchParams({ product: e.target.value });
                            }}
                            className="h-10 rounded-[var(--radius-input)] border border-border bg-surface px-3 text-sm text-text outline-none focus:border-brand"
                        >
                            {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>
                    )}
                    <Button onClick={() => setShowModal(true)} disabled={!productId}>
                        <Plus size={16} />
                        Yeni agent
                    </Button>
                </div>
            </div>

            {agents?.length === 0 && (
                <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-border py-16 text-center">
                    <Bot size={28} className="mb-3 text-text-muted" />
                    <p className="text-sm text-text-muted">Henüz agent yok.</p>
                    <Button size="sm" variant="secondary" className="mt-4" onClick={() => setShowModal(true)}>
                        İlk agent'ını oluştur
                    </Button>
                </div>
            )}

            {agents?.length > 0 && roleCounts.size > 1 && (
                <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Türe göre filtrele">
                    <button type="button" onClick={() => setRoleFilter('all')} aria-pressed={activeFilter === 'all'} className={filterChip(activeFilter === 'all')}>
                        Tümü
                        <span className="text-text-muted">{agents.length}</span>
                    </button>
                    {AGENT_ROLES.filter((r) => roleCounts.has(r.id)).map((r) => {
                        const Icon = ROLE_ICONS[r.id];
                        const active = activeFilter === r.id;
                        return (
                            <button key={r.id} type="button" onClick={() => setRoleFilter(r.id)} aria-pressed={active} className={filterChip(active)}>
                                <Icon size={13} className={active ? 'text-brand' : ''} />
                                {r.label}
                                <span className="text-text-muted">{roleCounts.get(r.id)}</span>
                            </button>
                        );
                    })}
                </div>
            )}

            {agents?.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {visibleAgents.map((a) => {
                        const agentRole = findAgentRole(a.persona?.role);
                        const RoleIcon = ROLE_ICONS[agentRole.id] || Bot;
                        return (
                            <Link
                                key={a._id}
                                to={`/agents/${a._id}`}
                                className="card-lift group rounded-[var(--radius-card)] border border-border bg-surface p-5 hover:border-brand/50"
                            >
                                <div className="mb-3 flex items-center justify-between">
                                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/15 text-brand">
                                        <RoleIcon size={16} />
                                    </span>
                                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLE[a.status]}`}>
                                        {STATUS_LABEL[a.status]}
                                    </span>
                                </div>
                                <h3 className="font-semibold text-text group-hover:text-brand">{a.name}</h3>
                                <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                                    <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand">
                                        <RoleIcon size={11} />
                                        {agentRole.label}
                                    </span>
                                    {a.persona?.language?.toUpperCase() || 'EN'} · {AVATAR_LABEL[a.avatarProvider] || a.avatarProvider}
                                </p>
                            </Link>
                        );
                    })}
                </div>
            )}

            {showModal && productId && (
                <NewAgentModal productId={productId} onClose={() => setShowModal(false)} onCreated={onCreated} />
            )}
        </div>
    );
}
