import { z } from 'zod';
import { getDomain } from 'tldts';

export * from './dynamic-playbook.js';
export * from './conversation-events.js';
export * from './analyst-proposals.js';
export * from './participant-memory.js';
export * from './sales-outcomes.js';
export * from './engagement-settings.js';

/**
 * Returns 4, 6, or 0 (not an IP literal) — a browser-safe stand-in for
 * node:net's `isIP`. This module is shared between the API (Node) and the
 * console/visitor apps (browser via Vite), and node:net can't be bundled
 * client-side, so the IP-literal check is reimplemented locally rather than
 * imported.
 */
function ipLiteralVersion(host) {
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
        return host.split('.').every((octet) => Number(octet) <= 255) ? 4 : 0;
    }
    if (host.includes(':') && /^[0-9a-fA-F:]+$/.test(host)) {
        return 6;
    }
    return 0;
}

/**
 * True if `host` is a literal IP in a range that's reserved for
 * internal/local use rather than the public internet.
 *
 * These aren't arbitrary numbers — they're blocks formally set aside by
 * RFC 1918 (private networks) and RFC 3927 (link-local) as "never routed on
 * the public internet". No real public website's primary address can
 * legitimately sit in one of these ranges — landing there means "this is
 * either an internal network device or localhost itself".
 *
 * 169.254.169.254 gets its own explicit check for a reason beyond being
 * link-local: it's the standardised cloud instance metadata address on
 * AWS/GCP/Azure/DigitalOcean alike. That single line catches both "link-local
 * in general" and "the specific address that leaks cloud credentials" at
 * once — it's the first thing anyone writing SSRF protection checks for.
 *
 * Only handles IP literals; a hostname that *resolves* to one of these
 * ranges (DNS rebinding) isn't caught here — that needs a request-time /
 * network-egress check, out of scope for a synchronous schema validator.
 */
function isPrivateOrReservedIp(host) {
    const version = ipLiteralVersion(host);
    if (version === 4) {
        const [a, b] = host.split('.').map(Number);
        if (a === 10) return true;                          // 10.0.0.0/8      — RFC1918 private network
        if (a === 127) return true;                          // 127.0.0.0/8     — loopback ("the machine itself")
        if (a === 169 && b === 254) return true;              // 169.254.0.0/16  — link-local, incl. cloud metadata (169.254.169.254)
        if (a === 172 && b >= 16 && b <= 31) return true;     // 172.16.0.0/12   — RFC1918 private network
        if (a === 192 && b === 168) return true;              // 192.168.0.0/16  — RFC1918 private network (home/office routers)
        if (a === 0) return true;                             // 0.0.0.0/8       — "this network" / unspecified
        return false;
    }
    if (version === 6) {
        const h = host.toLowerCase();
        // Same logic, IPv6's own reserved prefixes:
        return h === '::1'                                    // loopback (IPv6 equivalent of 127.0.0.1)
            || h.startsWith('fe80:')                          // link-local (IPv6 equivalent of 169.254.x.x)
            || h.startsWith('fc') || h.startsWith('fd');       // Unique Local Address — RFC4193 private network (IPv6 equivalent of 192.168.x.x)
    }
    return false; // not an IP literal (a hostname) — DNS-rebinding risk, handled at the network layer, not here
}

function isSafeProductUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname.replace(/^\[|\]$/g, ''); // strip IPv6 [] brackets
    if (host === 'localhost' || isPrivateOrReservedIp(host)) return false;
    return true;
}

// ─── Enums ────────────────────────────────────────────────────
export const KnowledgeSourceType = z.enum(['text', 'document', 'image', 'video', 'url', 'api']);
export const IngestionStatus = z.enum(['pending', 'processing', 'ready', 'failed']);
export const AgentStatus = z.enum(['draft', 'active', 'paused', 'archived']);
export const AvatarProvider = z.enum(['voice-only', 'tavus', 'simli', 'heygen', 'did']);
export const ScreenMode = z.enum(['none', 'guided-tour', 'customer-share']);

// ─── Auth ─────────────────────────────────────────────────────
export const RegisterInput = z.object({
    email: z.string().email(),
    password: z.string().min(8),
    name: z.string().min(1)
});

export const LoginInput = z.object({
    email: z.string().email(),
    password: z.string().min(1)
});

// ─── Product ──────────────────────────────────────────────────
export const ProductInput = z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    // Must be a public http(s) URL — the guided tour (@repo/screen) trusts
    // this as its navigation root, so file:/private-IP/cloud-metadata values
    // can't be allowed in at the source.
    websiteUrl: z.string().url().refine(isSafeProductUrl, {
        message: 'websiteUrl must be a public http(s) URL'
    }).optional(),
    // Sister/portfolio domains the guided tour is also allowed to visit.
    tourAllowedDomains: z.array(
        z.string().url().refine(isSafeProductUrl, {
            message: 'tourAllowedDomains entries must be public http(s) URLs'
        })
    ).default([]),
    demoSession: z.any().optional()
});

/** Console-facing discovery authoring; runtime policy is compiled server-side. */
export const ProductDiscoveryInput = z.object({
    enabled: z.boolean(),
    priorities: z.object({
        industry: z.enum(['important', 'helpful', 'off']).default('off'),
        teamSize: z.enum(['important', 'helpful', 'off']).default('off'),
        primaryGoal: z.enum(['important', 'helpful', 'off']).default('off')
    }).strict()
}).strict().superRefine((value, ctx) => {
    if (value.enabled && Object.values(value.priorities).every((priority) => priority === 'off')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['priorities'],
            message: 'At least one discovery field must be enabled' });
    }
});

// ─── Integrations / Webhooks ──────────────────────────────────
// Supported event types for webhook filtering
export const WEBHOOK_EVENTS = /** @type {const} */ ([
    'lead.captured',
    'session.started',
    'session.ended',
    'session.summary'
]);

export const WebhookInput = z.object({
    /** Public HTTPS endpoint. Private/loopback IPs are blocked (SSRF guard). */
    url: z.string().url().refine(isSafeProductUrl, {
        message: 'url must be a public http(s) URL (no private IPs or localhost)'
    }),
    /** Optional custom HMAC-SHA256 signing secret. Auto-generated if omitted. */
    secret: z.string().min(8).optional(),
    /** Specific event types to subscribe to. Empty array = subscribe to all. */
    events: z.array(z.enum(WEBHOOK_EVENTS)).default([]),
    active: z.boolean().default(true)
});

// ─── Knowledge sources ────────────────────────────────────────
export const KnowledgeSourceInput = z.object({
    productId: z.string(),
    type: KnowledgeSourceType,
    title: z.string().optional(),
    // text content OR a storage/external reference depending on type
    content: z.string().optional(),
    fileKey: z.string().optional(),
    mimeType: z.string().optional(), // MIME type of the uploaded file (e.g. 'application/pdf')
    url: z.string().url().optional(),
    accessMode: z.enum(['public', 'authenticated']).default('public')
}).superRefine((value, ctx) => {
    if (value.accessMode === 'authenticated' && value.type !== 'url') {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['accessMode'],
            message: 'Kimlik doğrulamalı tarama yalnızca URL kaynaklarında kullanılabilir'
        });
    }
});

// PATCH /knowledge/:id — title-only rename, editable-text save (content for
// type=text, extractedText for editable document/zip-child sources), or a
// file replacement (fileKey/mimeType, which re-runs the whole ingest pipeline).
export const KnowledgeSourceUpdateInput = z
    .object({
        title: z.string().optional(),
        content: z.string().optional(),
        extractedText: z.string().optional(),
        fileKey: z.string().optional(),
        mimeType: z.string().optional()
    })
    .refine((val) => Object.keys(val).length > 0, { message: 'En az bir alan gerekli' });

// PATCH /knowledge/topics/:id — customer edits to a Site Bilgisi (KnowledgeTopic)
// document: title, body (markdown), or re-parenting it in the topic tree.
export const KnowledgeTopicUpdateInput = z
    .object({
        title: z.string().min(1).optional(),
        body: z.string().optional(),
        parentTopicId: z.string().nullable().optional()
    })
    .refine((val) => Object.keys(val).length > 0, { message: 'En az bir alan gerekli' });

// ─── Agent persona / configuration ────────────────────────────

/**
 * Hard ceiling on how many visitors one agent presents to at once (the agent
 * itself is not counted). A safety cap against a misconfigured/abusive value
 * blowing up room + realtime cost; the LiveKit room is created with
 * maxParticipants = this + 1. Plain constant, not env — this module is bundled
 * into the browser apps too.
 */
export const MAX_ROOM_PARTICIPANTS = 20;

export const REALTIME_VOICES = [
    { id: 'cedar', label: 'Cedar (Doğal, Güvenilir)' },
    { id: 'coral', label: 'Coral (Enerjik, Sıcak)' },
    { id: 'marin', label: 'Marin (Berrak, Samimi)' },
    { id: 'shimmer', label: 'Shimmer (Net, Açık)' },
    { id: 'alloy', label: 'Alloy (Dengeli, Nötr)' },
    { id: 'echo', label: 'Echo (Sakin, Derin)' },
    { id: 'ash', label: 'Ash (Kendinden Emin)' },
    { id: 'sage', label: 'Sage (Profesyonel, Olgun)' },
    { id: 'verse', label: 'Verse (Akıcı, Dinamik)' },
    { id: 'ballad', label: 'Ballad (Yumuşak, Anlatıcı)' }
];

/**
 * Agent categories — what job the agent does on the visitor's side. The
 * category picks the agent's identity, job rules and way of speaking in the
 * system prompt (packages/agent/src/agent-roles.js owns that prompt text) and
 * how fast it talks (`speechSpeed`, the realtime voice's output speed). Only
 * the 'custom' category uses `persona.instructions` — the owner's own prompt
 * for that agent; the ready-made categories run on their built-in rules.
 * 'sales' is the default so agents saved before this field existed keep their
 * exact behavior.
 *
 * `defaultVoice`, `defaultTone` and `defaultGoals` only pre-fill the console's
 * new-agent form; the owner can change all of them.
 */
export const AGENT_ROLE_IDS = ['sales', 'teacher', 'guide', 'support', 'custom'];
export const AgentRole = z.enum(AGENT_ROLE_IDS);

/** Max length of an agent's owner-written instructions (its own prompt). */
export const AGENT_INSTRUCTIONS_MAX = 4000;

export const AGENT_ROLES = [
    {
        id: 'sales',
        label: 'Satış temsilcisi',
        description: 'Ürününüzü tanıtır, ihtiyacı anlar ve müşteriyi bir sonraki adıma taşır.',
        speaking: 'Akıcı, enerjik ve ikna edici konuşur.',
        namePlaceholder: 'Satış Asistanı',
        defaultVoice: 'cedar',
        speechSpeed: 1,
        defaultTone: 'consultative, persuasive, concise, outcome-focused',
        defaultGoals: [
            'Müşterinin ihtiyacını hızlıca anlamak',
            'Ürün değerini iş sonucuna bağlayarak anlatmak',
            'Uygun olduğunda demo veya sonraki adıma ilerletmek'
        ]
    },
    {
        id: 'teacher',
        label: 'Öğretmen',
        description: 'Site üzerinden bir konuyu adım adım öğretir, anlaşılıp anlaşılmadığını kontrol eder.',
        speaking: 'Biraz daha yavaş ve net konuşur, önemli kavramları vurgular.',
        namePlaceholder: 'Eğitim Asistanı',
        defaultVoice: 'marin',
        speechSpeed: 0.92,
        defaultTone: 'patient, encouraging, clear',
        defaultGoals: [
            'Öğrencinin seviyesini anlamak',
            'Konuyu küçük adımlarla ve örneklerle anlatmak',
            'Kısa sorularla anlaşıldığını kontrol etmek'
        ]
    },
    {
        id: 'guide',
        label: 'Rehber',
        description: 'Siteyi tanıtır; aranan sayfayı açar ve neyin nerede olduğunu ekranda gösterir.',
        speaking: 'Kısa, sıcak ve yön gösteren cümlelerle konuşur.',
        namePlaceholder: 'Rehber Asistan',
        defaultVoice: 'coral',
        speechSpeed: 1,
        defaultTone: 'friendly, clear, welcoming',
        defaultGoals: [
            'Ziyaretçinin ne aradığını anlamak',
            'Onu doğru sayfaya ya da bölüme götürmek',
            'Neyin nerede olduğunu ekranda göstermek'
        ]
    },
    {
        id: 'support',
        label: 'Müşteri desteği',
        description: 'Soruları yanıtlar, sorunu adım adım çözer, gerekirse ekibe aktarır.',
        speaking: 'Sakin ve güven veren bir tonla, acele etmeden konuşur.',
        namePlaceholder: 'Destek Asistanı',
        defaultVoice: 'sage',
        speechSpeed: 0.96,
        defaultTone: 'calm, empathetic, precise',
        defaultGoals: [
            'Sorunu net olarak anlamak',
            'Çözümü adım adım göstermek',
            'Çözülemeyen konuyu ekibe aktarmak'
        ]
    },
    {
        id: 'custom',
        label: 'Özel',
        description: 'Rolünü tamamen siz tanımlarsınız: danışman, karşılama asistanı ya da bambaşka bir şey.',
        speaking: 'Sizin talimatlarınıza göre konuşur.',
        namePlaceholder: 'AI Asistan',
        defaultVoice: 'cedar',
        speechSpeed: 1,
        defaultTone: 'friendly, expert, concise',
        defaultGoals: []
    }
];

/** The category entry for a role id; unknown/missing values are sales agents. */
export function findAgentRole(id) {
    return AGENT_ROLES.find((r) => r.id === id) || AGENT_ROLES[0];
}

export const AgentConfigInput = z.object({
    productId: z.string(),
    name: z.string().min(1),
    persona: z
        .object({
            tone: z.string().default('friendly, expert, concise'),
            language: z.string().default('en'),
            goals: z.array(z.string()).default([]),
            guardrails: z.array(z.string()).default([]),
            // 'custom' default mirrors the Mongoose schema default — see
            // Agent.js's comment for why 'marketing' would be unsafe here.
            archetype: z.enum(['marketing', 'technical', 'custom']).default('custom'),
            voice: z.string().default('cedar'),
            role: AgentRole.default('sales'),
            instructions: z.string().max(AGENT_INSTRUCTIONS_MAX).default('')
        })
        .default({}),
    avatarProvider: AvatarProvider.default('voice-only'),
    screenModes: z.array(ScreenMode).default(['guided-tour', 'customer-share']),
    // How many visitors this agent presents to at once (agent not counted).
    // 1 = original single-visitor behavior.
    maxParticipants: z.coerce.number().int().min(1).max(MAX_ROOM_PARTICIPANTS).default(1),
    // Start 1-on-1 calls with an AI-generated adaptive questionnaire that
    // produces a per-visitor tour plan.
    preCallSurveyEnabled: z.boolean().default(false),
    // optional live tool access to the seller's product
    toolAccess: z
        .object({
            enabled: z.boolean().default(false),
            baseUrl: z.string().url().optional(),
            openApiUrl: z.string().url().optional(),
            mcpUrl: z.string().url().optional()
        })
        .default({})
});

/**
 * Partial update schema for PATCH /agents/:id.
 * All fields optional — only provided fields are updated.
 */
export const AgentUpdateInput = z.object({
    name: z.string().min(1).optional(),
    persona: z
        .object({
            tone: z.string().optional(),
            language: z.string().optional(),
            goals: z.array(z.string()).optional(),
            guardrails: z.array(z.string()).optional(),
            archetype: z.enum(['marketing', 'technical', 'custom']).optional(),
            voice: z.string().optional(),
            role: AgentRole.optional(),
            instructions: z.string().max(AGENT_INSTRUCTIONS_MAX).optional()
        })
        .optional(),
    avatarProvider: AvatarProvider.optional(),
    screenModes: z.array(ScreenMode).optional(),
    maxParticipants: z.coerce.number().int().min(1).max(MAX_ROOM_PARTICIPANTS).optional(),
    preCallSurveyEnabled: z.boolean().optional(),
    toolAccess: z
        .object({
            enabled: z.boolean().optional(),
            baseUrl: z.string().url().optional(),
            openApiUrl: z.string().url().optional(),
            mcpUrl: z.string().url().optional()
        })
        .optional()
}).refine(data => Object.keys(data).length > 0, {
    message: 'En az bir alan güncellenmeli'
});

/**
 * Partial update schema for PATCH /products/:id.
 * All fields optional — only provided fields are updated.
 */
export const ProductUpdateInput = z.object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    websiteUrl: z.string().url().refine(isSafeProductUrl, {
        message: 'websiteUrl must be a public http(s) URL'
    }).optional(),
    tourAllowedDomains: z.array(
        z.string().url().refine(isSafeProductUrl, {
            message: 'tourAllowedDomains entries must be public http(s) URLs'
        })
    ).optional(),
    demoSession: z.any().optional()
}).refine(data => Object.keys(data).length > 0, {
    message: 'En az bir alan güncellenmeli'
});

// ─── Realtime session ─────────────────────────────────────────
export const AuthMaterial = z.object({
    cookies: z.array(z.any()).optional(),
    localStorage: z.record(z.string()).optional()
});

export const CreateSessionInput = z.object({
    shareToken: z.string(),
    visitorName: z.string().optional(),
    transientAuth: AuthMaterial.optional(),
    // Mobile Phase 3: tags the session so it shows up in GET /sessions/mine.
    visitorId: z.string().optional(),
    // Görev #11 rejoin: a stable id the visitor keeps in localStorage, so a
    // reconnect to the same meeting is recognised as the same person.
    visitorKey: z.string().max(64).optional(),
    // Görev #7: opaque handle to a server-stashed pre-call survey result
    // (intent + generated tour plan) produced by POST /prejoin/:token/finalize.
    planToken: z.string().max(64).optional()
});

/** Max length of a visitor's written comment on the post-call rating. */
export const SESSION_FEEDBACK_COMMENT_MAX = 1000;

// Post-call rating: the visitor scores the conversation 1-5 (optionally with a
// comment) on the screen shown after the call ends. Public — like
// POST /sessions/:id/end it is authorized by the session's roomName.
export const SessionFeedbackInput = z.object({
    roomName: z.string().min(1).max(200),
    rating: z.coerce.number().int().min(1).max(5),
    comment: z.string().trim().max(SESSION_FEEDBACK_COMMENT_MAX).optional(),
    // Same stable per-visitor id as CreateSessionInput: in a group session each
    // visitor rates once, and re-sending replaces that visitor's own rating.
    visitorKey: z.string().max(64).optional()
});

// Görev #7 — pre-call survey rounds: the client re-sends every answer so far
// each round (stateless, like the chat endpoint).
export const PreCallSurveyInput = z.object({
    answers: z
        .array(z.object({ q: z.string().max(400), a: z.string().max(1200) }))
        .max(12)
        .default([])
});

// ─── Mobile Phase 3: Push & Saved Conversations ───────────────────────────
export const MagicLinkRequestInput = z.object({
    email: z.string().email(),
    visitorId: z.string().optional()
});

export const MagicLinkVerifyInput = z.object({
    token: z.string().min(1)
});

export const DeviceRegisterInput = z.object({
    visitorId: z.string().optional(),
    // Optional: callers establish the lightweight visitorId identity before
    // push permission is ever requested (see mobile app/src/visitorIdentity.js),
    // then call this again with a real token once the user grants permission.
    expoPushToken: z.string().min(1).optional(),
    platform: z.enum(['ios', 'android', 'web']).default('ios')
});

// Body for POST /embed/:token/session — the share token itself travels in the
// URL (set by the origin-checked embed route), not in the body.
export const EmbedSessionInput = z.object({
    visitorName: z.string().optional(),
    // The loader knows its own SPA route better than the Referer header does;
    // still optional since a plain page load has nothing more specific to send.
    pageUrl: z.string().url().optional(),
    transientAuth: AuthMaterial.optional()
});

export const SessionToken = z.object({
    roomName: z.string(),
    token: z.string(),
    livekitUrl: z.string()
});

// ─── Embed widget (Phase 5) ───────────────────────────────────

const HOSTNAME_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * True if `value` is a valid embed-domain pattern: a lowercase hostname with
 * an optional leading `*.` wildcard (e.g. `acme.com`, `*.acme.com`).
 *
 * Deliberately rejects IP literals — the allowlist names *who the seller is*
 * (their web properties), and legitimate customer sites are reached by name,
 * not by address. Accepting IPs would only widen the surface the runtime
 * origin check has to reason about. Single-label hosts (`localhost`) are
 * valid *patterns* so dev setups can be stored; whether localhost is honoured
 * at request time is the origin middleware's call (dev only, per the md).
 */
export function isValidEmbedDomainPattern(value) {
    if (typeof value !== 'string') return false;
    const host = value.startsWith('*.') ? value.slice(2) : value;
    if (!host || host.length > 253) return false;
    if (ipLiteralVersion(host) !== 0) return false;
    return host.split('.').every((label) => label.length <= 63 && HOSTNAME_LABEL.test(label));
}

/**
 * True if `hostname` (from a request's Origin header, already parsed and
 * lowercased by the caller) is covered by allowlist `pattern`.
 *
 * Exact patterns match only themselves. Wildcard patterns match subdomains
 * only — `*.acme.com` covers `app.acme.com` but neither the apex `acme.com`
 * (sellers add both entries when they want both) nor lookalikes like
 * `evilacme.com`: the comparison keeps the leading dot of the suffix, so a
 * hostname can't satisfy it without a real label boundary.
 */
export function matchesEmbedDomain(hostname, pattern) {
    if (typeof hostname !== 'string' || !isValidEmbedDomainPattern(pattern)) return false;
    const host = hostname.toLowerCase();
    if (pattern.startsWith('*.')) {
        const suffix = pattern.slice(1); // '.acme.com' — dot kept on purpose
        return host.length > suffix.length && host.endsWith(suffix);
    }
    return host === pattern;
}

export const EmbedDomainPattern = z
    .string()
    .trim()
    .toLowerCase()
    .refine(isValidEmbedDomainPattern, {
        message: 'must be a hostname, optionally with a leading *. wildcard (e.g. acme.com, *.acme.com)'
    });

export const EmbedConfigInput = z.object({
    theme: z
        .object({
            primaryColor: z
                .string()
                .regex(/^#[0-9a-f]{6}$/i, 'must be a #rrggbb hex color')
                .default('#4f46e5'),
            mode: z.enum(['light', 'dark', 'auto']).default('auto')
        })
        .default({}),
    launcher: z
        .object({
            position: z.enum(['bottom-right', 'bottom-left']).default('bottom-right'),
            label: z.string().min(1).max(40).default('Talk to sales')
        })
        .default({}),
    greeting: z.string().max(300).optional(),
    micAutoPrompt: z.boolean().default(false),
    rateCaps: z
        .object({
            sessionsPerIpPerHour: z.number().int().min(1).max(1000).default(6),
            sessionsPerOriginPerHour: z.number().int().min(1).max(10000).default(60)
        })
        .default({}),
    domains: z.array(EmbedDomainPattern).max(20).default([])
});

// ─── Playbook (guided presentation flow) ──────────────────────
// One agent, one ordered list of steps the agent walks a visitor through.
// See md/backend/agent_flow.md for why this is a flat list and not a graph.

export const PlaybookNodeMode = z.enum(['important', 'situational', 'skip-if-no-answer']);

// Optional migration bridge into the dynamic obligation model. `mode` keeps
// governing the proven legacy runtime; requirement is inert there and is
// consumed only by the shadow/new runtime compiler.
export const PlaybookNodeRequirement = z.enum([
    'required_before_close',
    'required_if_relevant',
    'preferred',
    'optional'
]);

export const PlaybookNodeType = z.enum(['narrative', 'survey']);

export const PlaybookSurveyFieldKeyInput = z
    .string()
    .trim()
    .regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/);

/** Converts optional, untrusted generator output into a safe machine key.
 * Invalid keys are metadata loss, not a reason to discard an otherwise valid
 * playbook draft. The persistence boundary still validates non-null keys. */
export function normalizePlaybookSurveyFieldKey(value) {
    const parsed = PlaybookSurveyFieldKeyInput.safeParse(value);
    return parsed.success ? parsed.data : null;
}

export const PlaybookSurveyOptionInput = z.object({
    value: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
    label: z.string().trim().min(1).max(120)
});

export const PlaybookSurveyInput = z
    .object({
        question: z.string().trim().min(1).max(400),
        /** Optional CRM destination for the canonical answer. */
        fieldKey: PlaybookSurveyFieldKeyInput.nullable().default(null),
        answerType: z.enum(['single-choice', 'text']).default('single-choice'),
        options: z.array(PlaybookSurveyOptionInput).max(8).default([]),
        allowFreeText: z.boolean().default(false),
        required: z.boolean().default(true)
    })
    .superRefine((survey, ctx) => {
        if (survey.answerType === 'single-choice' && survey.options.length < 2) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['options'],
                message: 'single-choice surveys require at least two options'
            });
        }
        if (survey.answerType === 'text' && survey.options.length > 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['options'],
                message: 'text surveys cannot define options'
            });
        }
        const values = survey.options.map((option) => option.value);
        if (new Set(values).size !== values.length) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['options'],
                message: 'survey option values must be unique'
            });
        }
    });

export const PlaybookNodeInput = z.object({
    id: z.string().min(1).max(64),
    order: z.number().int().min(1),
    type: PlaybookNodeType.default('narrative'),
    /** Page to put on screen for this step. Null means "stay on whatever is
     *  showing" — and if nothing is showing, the agent simply talks. */
    url: z
        .string()
        .refine(isSafeProductUrl, { message: 'must be a public http(s) URL' })
        .nullable()
        .default(null),
    /** The marketer's private note about what to cover. Never spoken verbatim —
     *  the worker wraps it before the model ever sees it (see wrapDirective). */
    directive: z.string().trim().min(1).max(600),
    /** Ordered natural-language screen actions for this step, e.g. ["Category
     *  alanına tıkla", "\"Staff\" yaz", "Staff sonucuna tıkla"]. Resolved at
     *  runtime by the model, not by stored selectors — it picks whichever
     *  concrete action (click, point, scroll, fill) each one actually is. */
    actions: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
    /** @deprecated Accepted only while pre-actions clients and persisted
     *  playbooks are upgraded. normalizePlaybook converts it at the boundary. */
    attach: z.string().trim().max(200).nullable().optional(),
    mode: PlaybookNodeMode.default('situational'),
    requirement: PlaybookNodeRequirement.nullable().default(null),
    survey: PlaybookSurveyInput.nullable().default(null)
}).superRefine((node, ctx) => {
    if (node.type === 'survey' && !node.survey) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['survey'],
            message: 'survey nodes require survey configuration'
        });
    }
    if (node.type === 'narrative' && node.survey) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['survey'],
            message: 'narrative nodes cannot carry survey configuration'
        });
    }
});

export const PlaybookInput = z.object({
    nodes: z.array(PlaybookNodeInput).max(40).default([]),
    enabled: z.boolean().default(true)
});

/** Draft-generation intent. Generation never persists; its output must still
 * pass PlaybookInput before the editor is allowed to preview/apply it. */
export const PlaybookGenerationInput = z
    .object({
        source: z.enum(['ai', 'preset']).default('ai'),
        brief: z.string().trim().max(1500).default(''),
        strategy: z.enum(['consultative', 'storytelling', 'sector-aware']).default('consultative'),
        preset: z.enum(['discovery', 'guided-demo', 'qualification']).nullable().default(null),
        includeSurvey: z.boolean().default(true),
        maxNodes: z.coerce.number().int().min(3).max(10).default(6)
    })
    .superRefine((input, ctx) => {
        if (input.source === 'preset' && !input.preset) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['preset'],
                message: 'preset source requires a preset'
            });
        }
    });

/**
 * Turns the authored form into the executable form: drop steps with no
 * directive, sort by the order given, then renumber 1..N so the stored order
 * is always dense and canonical regardless of what the editor sent.
 *
 * This is the single place that translation happens, and it is deliberately a
 * named function rather than an extra stored field: today the authored and
 * executable forms are identical, so a second copy would only be a second
 * source of truth to fall out of sync. When a visual canvas arrives, its
 * compiler replaces this body — callers and the worker stay unchanged.
 *
 * @param {Array<object>} nodes
 * @returns {Array<object>}
 */
export function normalizePlaybook(nodes = []) {
    return nodes
        .filter((n) => n && typeof n.directive === 'string' && n.directive.trim().length > 0)
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((n, i) => {
            const { attach, ...node } = n;
            const actions = Array.isArray(n.actions)
                ? n.actions.map((action) => String(action).trim()).filter(Boolean).slice(0, 10)
                : [];
            return {
                ...node,
                order: i + 1,
                type: n.type || 'narrative',
                directive: n.directive.trim(),
                url: n.url || null,
                // Mongoose applies the new [] default while hydrating legacy
                // records, so an empty array must still fall back to attach.
                actions: actions.length ? actions : attach?.trim() ? [attach.trim()] : [],
                survey: n.type === 'survey' ? n.survey : null,
                mode: n.mode || 'situational'
            };
        });
}

/**
 * Whether the guided tour would actually be allowed to navigate to `url`.
 *
 * MUST stay in agreement with `trustKey` in @repo/screen's cobrowse.js, which
 * compares **registrable domains** via tldts — not hostnames. That distinction
 * is not cosmetic: `demo.cyberverse.com.tr` and `www.cyberverse.com.tr` share
 * one registrable domain, so a naive hostname or `endsWith` comparison would
 * reject a demo subdomain the runtime navigates to happily. `.com.tr` is a
 * multi-label public suffix, so this cannot be hand-rolled correctly.
 *
 * Checked in the editor as the marketer types, so a bad address is caught
 * there rather than in front of a customer mid-call; the API re-checks on save
 * because an allowlist can change after a playbook was written.
 *
 * @param {string} url
 * @param {{ websiteUrl?: string, tourAllowedDomains?: string[] }} product
 */
export function isTourNavigableUrl(url, { websiteUrl, tourAllowedDomains = [] } = {}) {
    if (!isSafeProductUrl(url)) return false;
    const key = registrableKey(url);
    if (!key) return false;

    const trusted = new Set();
    if (websiteUrl) {
        const k = registrableKey(websiteUrl);
        if (k) trusted.add(k);
    }
    for (const domain of tourAllowedDomains) {
        // Allowlist entries are bare domains, not URLs — give tldts a parsable
        // input rather than relying on it to guess.
        const k = registrableKey(/^https?:\/\//i.test(domain) ? domain : `https://${domain}`);
        if (k) trusted.add(k);
    }
    return trusted.has(key);
}

function registrableKey(value) {
    let parsed;
    try {
        parsed = new URL(value);
    } catch {
        return null;
    }
    return getDomain(value, { allowPrivateDomains: true }) || parsed.origin;
}

// ─── RAG retrieval ────────────────────────────────────────────
export const RetrievalQuery = z.object({
    productId: z.string(),
    query: z.string().min(1),
    topK: z.number().int().min(1).max(50).default(8)
});

export const RetrievedChunk = z.object({
    id: z.string(),
    sourceId: z.string(),
    text: z.string(),
    score: z.number(),
    metadata: z.record(z.unknown()).optional()
});
