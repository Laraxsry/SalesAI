import { describe, it, expect } from 'vitest';
import {
    AGENT_ROLES,
    AGENT_ROLE_IDS,
    AgentConfigInput,
    AgentUpdateInput,
    REALTIME_VOICES,
    findAgentRole,
    ProductInput,
    KnowledgeSourceInput,
    EmbedConfigInput,
    EmbedSessionInput,
    isValidEmbedDomainPattern,
    matchesEmbedDomain,
    PlaybookNodeInput,
    PlaybookInput,
    PlaybookGenerationInput,
    normalizePlaybook,
    normalizePlaybookSurveyFieldKey,
    isTourNavigableUrl
} from './index.js';

describe('KnowledgeSourceInput.accessMode', () => {
    it('defaults URL sources to public crawling', () => {
        const result = KnowledgeSourceInput.parse({
            productId: 'product-1',
            type: 'url',
            url: 'https://www.example.com'
        });
        expect(result.accessMode).toBe('public');
    });

    it('accepts a protected panel URL', () => {
        const result = KnowledgeSourceInput.safeParse({
            productId: 'product-1',
            type: 'url',
            url: 'https://app.example.com/dashboard',
            accessMode: 'authenticated'
        });
        expect(result.success).toBe(true);
    });

    it('rejects authenticated mode for non-URL sources', () => {
        const result = KnowledgeSourceInput.safeParse({
            productId: 'product-1',
            type: 'api',
            url: 'https://api.example.com/openapi.json',
            accessMode: 'authenticated'
        });
        expect(result.success).toBe(false);
    });
});

/**
 * ProductInput is the API boundary for POST /products. Its URL fields feed the
 * guided tour's SSRF trust root, so these tests pin down that unsafe schemes
 * and private/reserved IPs can never enter as websiteUrl/tourAllowedDomains.
 */
describe('ProductInput.websiteUrl', () => {
    it('accepts a normal public https URL', () => {
        const result = ProductInput.safeParse({ name: 'SalesAI', websiteUrl: 'https://salesai.example' });
        expect(result.success).toBe(true);
    });

    it('accepts a public http URL with a path', () => {
        const result = ProductInput.safeParse({ name: 'SalesAI', websiteUrl: 'http://salesai.example/pricing' });
        expect(result.success).toBe(true);
    });

    it('is optional (omitting it is valid)', () => {
        const result = ProductInput.safeParse({ name: 'SalesAI' });
        expect(result.success).toBe(true);
    });

    it.each([
        ['file scheme', 'file:///etc/passwd'],
        ['ftp scheme', 'ftp://internal/secret.txt'],
        ['cloud metadata IP', 'http://169.254.169.254/latest/meta-data/'],
        ['loopback IPv4', 'http://127.0.0.1:6379'],
        ['localhost hostname', 'http://localhost:3000'],
        ['private 10.x', 'http://10.0.0.5'],
        ['private 192.168.x', 'http://192.168.1.5'],
        ['private 172.16.x', 'http://172.16.0.1'],
        ['loopback IPv6', 'http://[::1]:8080']
    ])('rejects %s', (_label, url) => {
        const result = ProductInput.safeParse({ name: 'SalesAI', websiteUrl: url });
        expect(result.success).toBe(false);
    });
});

describe('ProductInput.tourAllowedDomains', () => {
    it('defaults to an empty array when omitted', () => {
        const result = ProductInput.safeParse({ name: 'SalesAI' });
        expect(result.success).toBe(true);
        expect(result.data.tourAllowedDomains).toEqual([]);
    });

    it('accepts a list of public URLs', () => {
        const result = ProductInput.safeParse({
            name: 'SalesAI',
            tourAllowedDomains: ['https://salesai.example', 'https://docs.salesai.example']
        });
        expect(result.success).toBe(true);
    });

    it('rejects the whole list if any entry is a private/reserved address', () => {
        const result = ProductInput.safeParse({
            name: 'SalesAI',
            tourAllowedDomains: ['https://salesai.example', 'http://169.254.169.254/']
        });
        expect(result.success).toBe(false);
    });
});

/**
 * The embed domain pattern + matcher pair is the widget's origin trust
 * boundary (Phase 5): patterns are validated here at the API edge and matched
 * at request time by the embed origin middleware. Both halves live in this
 * package precisely so these tests can pin them together — a lookalike domain
 * slipping past the wildcard would silently open the widget to any site.
 */
describe('isValidEmbedDomainPattern', () => {
    it.each([
        ['bare domain', 'salesai.example'],
        ['subdomain', 'app.salesai.example'],
        ['wildcard', '*.salesai.example'],
        ['single label (dev localhost)', 'localhost'],
        ['hyphenated label', 'my-app.salesai.example']
    ])('accepts %s', (_label, pattern) => {
        expect(isValidEmbedDomainPattern(pattern)).toBe(true);
    });

    it.each([
        ['empty string', ''],
        ['bare wildcard', '*.'],
        ['wildcard without dot', '*salesai.example'],
        ['inner wildcard', 'app.*.salesai.example'],
        ['scheme included', 'https://salesai.example'],
        ['port included', 'salesai.example:5173'],
        ['path included', 'salesai.example/widget'],
        ['IPv4 literal', '192.168.1.5'],
        ['IPv6 literal', '::1'],
        ['leading hyphen label', '-bad.salesai.example'],
        ['empty label (double dot)', 'app..salesai.example']
    ])('rejects %s', (_label, pattern) => {
        expect(isValidEmbedDomainPattern(pattern)).toBe(false);
    });
});

describe('matchesEmbedDomain', () => {
    it('matches an exact pattern only against itself', () => {
        expect(matchesEmbedDomain('salesai.example', 'salesai.example')).toBe(true);
        expect(matchesEmbedDomain('app.salesai.example', 'salesai.example')).toBe(false);
        expect(matchesEmbedDomain('salesai.example.attacker.example', 'salesai.example')).toBe(false);
    });

    it('matches wildcard patterns against subdomains at any depth', () => {
        expect(matchesEmbedDomain('app.salesai.example', '*.salesai.example')).toBe(true);
        expect(matchesEmbedDomain('deep.app.salesai.example', '*.salesai.example')).toBe(true);
    });

    it('wildcard does NOT match the apex domain itself', () => {
        expect(matchesEmbedDomain('salesai.example', '*.salesai.example')).toBe(false);
    });

    it('wildcard does NOT match lookalike suffixes without a label boundary', () => {
        expect(matchesEmbedDomain('evilsalesai.example', '*.salesai.example')).toBe(false);
        expect(matchesEmbedDomain('untrusted.example', '*.salesai.example')).toBe(false);
    });

    it('is case-insensitive on the hostname side', () => {
        expect(matchesEmbedDomain('App.SalesAI.example', '*.salesai.example')).toBe(true);
    });

    it('rejects anything when the pattern itself is invalid', () => {
        expect(matchesEmbedDomain('salesai.example', 'https://salesai.example')).toBe(false);
        expect(matchesEmbedDomain('salesai.example', '')).toBe(false);
    });
});

describe('EmbedConfigInput', () => {
    it('applies documented defaults on an empty body', () => {
        const result = EmbedConfigInput.safeParse({});
        expect(result.success).toBe(true);
        expect(result.data.theme).toEqual({ primaryColor: '#4f46e5', mode: 'auto' });
        expect(result.data.launcher).toEqual({ position: 'bottom-right', label: 'Talk to sales' });
        expect(result.data.micAutoPrompt).toBe(false);
        expect(result.data.rateCaps).toEqual({ sessionsPerIpPerHour: 6, sessionsPerOriginPerHour: 60 });
        expect(result.data.domains).toEqual([]);
    });

    it('accepts a full valid config and lowercases domains', () => {
        const result = EmbedConfigInput.safeParse({
            theme: { primaryColor: '#FF8800', mode: 'dark' },
            launcher: { position: 'bottom-left', label: 'Chat with us' },
            greeting: 'Hi! Ask me anything.',
            micAutoPrompt: true,
            rateCaps: { sessionsPerIpPerHour: 10, sessionsPerOriginPerHour: 120 },
            domains: ['SalesAI.example', '*.salesai.example']
        });
        expect(result.success).toBe(true);
        expect(result.data.domains).toEqual(['salesai.example', '*.salesai.example']);
    });

    it('rejects an invalid domain pattern in the list', () => {
        const result = EmbedConfigInput.safeParse({ domains: ['https://salesai.example'] });
        expect(result.success).toBe(false);
    });

    it('rejects a non-hex theme color', () => {
        const result = EmbedConfigInput.safeParse({ theme: { primaryColor: 'red' } });
        expect(result.success).toBe(false);
    });
});

describe('EmbedSessionInput', () => {
    it('accepts an empty body (both fields optional)', () => {
        const result = EmbedSessionInput.safeParse({});
        expect(result.success).toBe(true);
    });

    it('accepts a visitorName and a valid pageUrl', () => {
        const result = EmbedSessionInput.safeParse({
            visitorName: 'Jordan',
            pageUrl: 'https://salesai.example/pricing'
        });
        expect(result.success).toBe(true);
    });

    it('rejects a non-URL pageUrl', () => {
        const result = EmbedSessionInput.safeParse({ pageUrl: 'not-a-url' });
        expect(result.success).toBe(false);
    });
});

/**
 * PlaybookNodeInput / PlaybookInput are the API boundary for POST
 * /agents/:id/playbook — see md/backend/agent_flow.md. The `url` field feeds
 * the same guided-tour trust root as ProductInput.websiteUrl, so it carries
 * the identical SSRF-safety refinement.
 */
describe('PlaybookNodeInput', () => {
    const base = { id: 'n1', order: 1, directive: 'Şirketi kısaca tanıt' };

    it('accepts a minimal node and defaults it to a narrative step', () => {
        const result = PlaybookNodeInput.safeParse(base);
        expect(result.success).toBe(true);
        expect(result.data.type).toBe('narrative');
        expect(result.data.url).toBeNull();
        expect(result.data.actions).toEqual([]);
        expect(result.data.survey).toBeNull();
        expect(result.data.mode).toBe('situational');
        expect(result.data.requirement).toBeNull();
    });

    it('accepts a configured single-choice survey node', () => {
        const result = PlaybookNodeInput.safeParse({
            ...base,
            type: 'survey',
            survey: {
                question: 'Hangi aracı kurumu kullanıyorsunuz?',
                options: [
                    { value: 'midas', label: 'Midas' },
                    { value: 'papara', label: 'Papara' }
                ],
                answerType: 'single-choice'
            }
        });
        expect(result.success).toBe(true);
        expect(result.data.survey.required).toBe(true);
        expect(result.data.survey.allowFreeText).toBe(false);
    });

    it('rejects a survey node without survey configuration', () => {
        expect(PlaybookNodeInput.safeParse({ ...base, type: 'survey' }).success).toBe(false);
    });

    it('rejects a single-choice survey with fewer than two options', () => {
        const result = PlaybookNodeInput.safeParse({
            ...base,
            type: 'survey',
            survey: {
                question: 'Seçiminiz?',
                answerType: 'single-choice',
                options: [{ value: 'only', label: 'Tek' }]
            }
        });
        expect(result.success).toBe(false);
    });

    it('accepts a full node with url, actions, and an explicit mode', () => {
        const result = PlaybookNodeInput.safeParse({
            ...base,
            url: 'https://demo.salesai.example/reports',
            actions: ['Rapor Ekle butonuna tıkla', 'Başlık alanına yaz'],
            mode: 'important'
        });
        expect(result.success).toBe(true);
        expect(result.data.mode).toBe('important');
        expect(result.data.actions).toEqual(['Rapor Ekle butonuna tıkla', 'Başlık alanına yaz']);
    });

    it('accepts an explicit dynamic requirement without changing legacy mode', () => {
        const result = PlaybookNodeInput.safeParse({
            ...base,
            mode: 'important',
            requirement: 'required_before_close'
        });

        expect(result.success).toBe(true);
        expect(result.data.mode).toBe('important');
        expect(result.data.requirement).toBe('required_before_close');
    });

    it('caps actions at 10', () => {
        const result = PlaybookNodeInput.safeParse({
            ...base,
            actions: Array.from({ length: 11 }, (_, i) => `Adım ${i}`)
        });
        expect(result.success).toBe(false);
    });

    it('rejects an empty directive', () => {
        const result = PlaybookNodeInput.safeParse({ ...base, directive: '' });
        expect(result.success).toBe(false);
    });

    it('rejects a directive that is only whitespace', () => {
        const result = PlaybookNodeInput.safeParse({ ...base, directive: '   ' });
        expect(result.success).toBe(false);
    });

    it('rejects an unsafe url (private IP), same guard as ProductInput.websiteUrl', () => {
        const result = PlaybookNodeInput.safeParse({ ...base, url: 'http://169.254.169.254/latest/meta-data/' });
        expect(result.success).toBe(false);
    });

    it('rejects an unknown mode', () => {
        const result = PlaybookNodeInput.safeParse({ ...base, mode: 'always' });
        expect(result.success).toBe(false);
    });
});

describe('PlaybookInput', () => {
    it('defaults to an empty, enabled playbook', () => {
        const result = PlaybookInput.safeParse({});
        expect(result.success).toBe(true);
        expect(result.data.nodes).toEqual([]);
        expect(result.data.enabled).toBe(true);
    });

    it('caps nodes at 40', () => {
        const nodes = Array.from({ length: 41 }, (_, i) => ({
            id: `n${i}`,
            order: i + 1,
            directive: `Adım ${i}`
        }));
        const result = PlaybookInput.safeParse({ nodes });
        expect(result.success).toBe(false);
    });

    it('accepts a legacy attach payload until persisted playbooks are migrated', () => {
        const parsed = PlaybookInput.parse({
            nodes: [{ id: 'legacy', order: 1, directive: 'Eski adım', attach: 'Rapor Ekle butonu' }]
        });
        expect(normalizePlaybook(parsed.nodes)[0]).toMatchObject({
            actions: ['Rapor Ekle butonu']
        });
    });
});

describe('PlaybookGenerationInput', () => {
    it('provides bounded AI-generation defaults', () => {
        expect(PlaybookGenerationInput.parse({})).toEqual({
            source: 'ai',
            brief: '',
            strategy: 'consultative',
            preset: null,
            includeSurvey: true,
            maxNodes: 6
        });
    });

    it('requires a named preset in preset mode', () => {
        expect(PlaybookGenerationInput.safeParse({ source: 'preset' }).success).toBe(false);
        expect(PlaybookGenerationInput.safeParse({ source: 'preset', preset: 'guided-demo' }).success).toBe(true);
    });

    it('rejects unbounded prompts and node counts', () => {
        expect(PlaybookGenerationInput.safeParse({ brief: 'x'.repeat(1501) }).success).toBe(false);
        expect(PlaybookGenerationInput.safeParse({ maxNodes: 11 }).success).toBe(false);
    });
});

describe('normalizePlaybook', () => {
    it('sorts by order and renumbers densely from 1', () => {
        const result = normalizePlaybook([
            { id: 'c', order: 30, directive: 'Üçüncü' },
            { id: 'a', order: 1, directive: 'Birinci' },
            { id: 'b', order: 10, directive: 'İkinci' }
        ]);
        expect(result.map((n) => n.id)).toEqual(['a', 'b', 'c']);
        expect(result.map((n) => n.order)).toEqual([1, 2, 3]);
    });

    it('drops nodes with a blank or missing directive', () => {
        const result = normalizePlaybook([
            { id: 'a', order: 1, directive: 'Kalır' },
            { id: 'b', order: 2, directive: '   ' },
            { id: 'c', order: 3 }
        ]);
        expect(result.map((n) => n.id)).toEqual(['a']);
    });

    it('trims the directive and normalizes an empty url to null', () => {
        const result = normalizePlaybook([
            { id: 'a', order: 1, directive: '  Boşluklu  ', url: '', actions: ['  '] }
        ]);
        expect(result[0].directive).toBe('Boşluklu');
        expect(result[0].url).toBeNull();
        expect(result[0].actions).toEqual([]);
    });

    it('coerces a legacy single `attach` string into a one-item actions list', () => {
        const result = normalizePlaybook([
            // Matches a hydrated legacy Mongoose node: the old field survives
            // while the new schema simultaneously supplies actions: [].
            { id: 'a', order: 1, directive: 'Eski format', attach: 'Rapor Ekle butonu', actions: [] }
        ]);
        expect(result[0].actions).toEqual(['Rapor Ekle butonu']);
        expect(result[0]).not.toHaveProperty('attach');
    });

    it('keeps new actions authoritative when a legacy attach also exists', () => {
        const result = normalizePlaybook([{
            id: 'a', order: 1, directive: 'Yeni format',
            attach: 'Eski hedef', actions: ['Yeni hedef']
        }]);
        expect(result[0].actions).toEqual(['Yeni hedef']);
        expect(result[0]).not.toHaveProperty('attach');
    });

    it('defaults a missing mode to situational', () => {
        const result = normalizePlaybook([{ id: 'a', order: 1, directive: 'x' }]);
        expect(result[0].mode).toBe('situational');
        expect(result[0].type).toBe('narrative');
        expect(result[0].survey).toBeNull();
    });

    it('preserves an explicitly authored closing requirement through normalization', () => {
        const result = normalizePlaybook([{
            id: 'close', order: 1, directive: 'Demo gününü netleştir',
            mode: 'important', requirement: 'required_before_close'
        }]);
        expect(result[0]).toMatchObject({
            mode: 'important', requirement: 'required_before_close'
        });
    });

    it('returns an empty array for an empty or undefined input', () => {
        expect(normalizePlaybook([])).toEqual([]);
        expect(normalizePlaybook()).toEqual([]);
    });
});

describe('normalizePlaybookSurveyFieldKey', () => {
    it('keeps a valid machine key and trims surrounding whitespace', () => {
        expect(normalizePlaybookSurveyFieldKey('  qualification.priority  '))
            .toBe('qualification.priority');
    });

    it.each(['müşteri.öncelik', 'qualification priority', '', null, undefined])(
        'drops invalid generator metadata without rejecting the playbook: %s',
        (value) => {
            expect(normalizePlaybookSurveyFieldKey(value)).toBeNull();
        }
    );
});

/**
 * isTourNavigableUrl must agree with @repo/screen's trustKey (registrable
 * domain via tldts), not raw hostname comparison — see
 * packages/screen/src/cobrowse.test.js for the cross-package agreement test.
 * demo.salesai.example and www.salesai.example intentionally share one
 * registrable domain here, mirroring the real Cyberverse reference scenario
 * (demo.cyberverse.com.tr / www.cyberverse.com.tr).
 */
describe('isTourNavigableUrl', () => {
    const product = { websiteUrl: 'https://www.salesai.example', tourAllowedDomains: [] };

    it('allows a URL on the product website itself', () => {
        expect(isTourNavigableUrl('https://www.salesai.example/pricing', product)).toBe(true);
    });

    it('allows a subdomain that shares the same registrable domain — no allowlist entry needed', () => {
        expect(isTourNavigableUrl('https://demo.salesai.example/reports', product)).toBe(true);
    });

    it('rejects an unrelated domain', () => {
        expect(isTourNavigableUrl('https://untrusted.example/', product)).toBe(false);
    });

    it('allows a domain only present in tourAllowedDomains', () => {
        const withAllowlist = { ...product, tourAllowedDomains: ['partner.example'] };
        expect(isTourNavigableUrl('https://partner.example/demo', withAllowlist)).toBe(true);
    });

    it('rejects an unsafe URL (private IP) even if it would otherwise match', () => {
        expect(isTourNavigableUrl('http://127.0.0.1/', { websiteUrl: 'http://127.0.0.1' })).toBe(false);
    });

    it('rejects when no websiteUrl or allowlist is configured', () => {
        expect(isTourNavigableUrl('https://www.salesai.example/pricing', {})).toBe(false);
    });
});

describe('agent categories', () => {
    it('every category has a label, a known default voice and a sane speaking speed', () => {
        const voices = new Set(REALTIME_VOICES.map((v) => v.id));
        expect(AGENT_ROLES.map((r) => r.id)).toEqual(AGENT_ROLE_IDS);
        for (const role of AGENT_ROLES) {
            expect(role.label).toBeTruthy();
            expect(voices.has(role.defaultVoice)).toBe(true);
            expect(role.speechSpeed).toBeGreaterThanOrEqual(0.8);
            expect(role.speechSpeed).toBeLessThanOrEqual(1.2);
        }
    });

    it('unknown or missing categories are sales agents', () => {
        expect(findAgentRole(undefined).id).toBe('sales');
        expect(findAgentRole('nope').id).toBe('sales');
        expect(findAgentRole('guide').id).toBe('guide');
    });

    it('new agents default to sales; updates accept a category and reject unknown ones', () => {
        expect(AgentConfigInput.parse({ productId: 'p', name: 'A' }).persona.role).toBe('sales');
        expect(AgentUpdateInput.parse({ persona: { role: 'teacher' } }).persona.role).toBe('teacher');
        expect(() => AgentUpdateInput.parse({ persona: { role: 'pirate' } })).toThrow();
    });
});

