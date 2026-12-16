import { Briefcase, GraduationCap, Compass, LifeBuoy, Sparkles } from 'lucide-react';

/** Console-side icon for each agent category (labels/defaults live in @repo/contracts AGENT_ROLES). */
export const ROLE_ICONS = {
    sales: Briefcase,
    teacher: GraduationCap,
    guide: Compass,
    support: LifeBuoy,
    custom: Sparkles
};

/** Plain-language names for an agent's avatar provider. */
export const AVATAR_LABEL = {
    'voice-only': 'Sadece sesli',
    tavus: 'Tavus (görüntülü)',
    simli: 'Simli (görüntülü)',
    heygen: 'HeyGen (görüntülü)',
    did: 'D-ID (görüntülü)'
};

/** Plain-language names for what the agent can do with the screen. */
export const SCREEN_MODE_LABEL = {
    'guided-tour': 'Siteyi gezdirebilir',
    'customer-share': 'Ziyaretçinin ekranını görebilir',
    none: 'Ekran kullanmaz'
};
