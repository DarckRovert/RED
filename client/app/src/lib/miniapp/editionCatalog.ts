/**
 * editionCatalog.ts — Catálogo Oficial de Mini-Apps por Edición de RED
 *
 * Separa estrictamente la Edición Pública ("public", 4 MiniApps públicas)
 * de la Edición Privada ("vs", solo MiniApps privadas por defecto;
 * las públicas son opt-in vía NEXT_PUBLIC_RED_INCLUDE_PUBLIC_APPS='true').
 */

import { RedAppBundle } from './RedSDKTypes';
import { bazaarAppBundle } from './builtin/bazaarApp';
import { meshWikiAppBundle } from './builtin/meshWikiApp';
import { p2pBattleshipAppBundle } from './builtin/p2pBattleshipApp';
import { biocyberneticHabitatAppBundle } from './builtin/biocyberneticHabitatApp';
import {
    CORPORATE_EDITION_ID,
    CORPORATE_EDITION_META,
    CORPORATE_ALLOW_PUBLIC_OTA,
    CORPORATE_AI_SYSTEM_PROMPT,
    CORPORATE_RAG_FRAGMENTS,
    CORPORATE_MINIAPP_BUNDLES,
    type CorporateEditionMeta,
    type CorporateRagFragment,
} from './corporate';

export type RedEditionId = 'public' | 'vs';

export const RED_EDITION: RedEditionId =
    process.env.NEXT_PUBLIC_RED_EDITION === 'vs' || CORPORATE_EDITION_ID === 'vs'
        ? 'vs'
        : 'public';

export const INCLUDE_PUBLIC_APPS: boolean =
    process.env.NEXT_PUBLIC_RED_INCLUDE_PUBLIC_APPS !== undefined
        ? process.env.NEXT_PUBLIC_RED_INCLUDE_PUBLIC_APPS !== 'false'
        : RED_EDITION !== 'vs';

export const PUBLIC_BUILTIN_BUNDLES: RedAppBundle[] = [
    bazaarAppBundle,
    meshWikiAppBundle,
    p2pBattleshipAppBundle,
    biocyberneticHabitatAppBundle,
];

export const ALLOW_PUBLIC_OTA: boolean =
    RED_EDITION === 'vs' ? Boolean(CORPORATE_ALLOW_PUBLIC_OTA) : true;

export function getCorporateAiSystemPrompt(): string | null {
    return RED_EDITION === 'vs' ? CORPORATE_AI_SYSTEM_PROMPT : null;
}

export function getCorporateRagFragments(): CorporateRagFragment[] {
    return RED_EDITION === 'vs' && Array.isArray(CORPORATE_RAG_FRAGMENTS)
        ? CORPORATE_RAG_FRAGMENTS
        : [];
}

export function getActiveEditionMeta(): CorporateEditionMeta | null {
    if (RED_EDITION !== 'vs') return null;
    return CORPORATE_EDITION_META;
}

export function getActiveBuiltinBundles(): RedAppBundle[] {
    if (RED_EDITION === 'vs') {
        return INCLUDE_PUBLIC_APPS
            ? [...CORPORATE_MINIAPP_BUNDLES, ...PUBLIC_BUILTIN_BUNDLES]
            : [...CORPORATE_MINIAPP_BUNDLES];
    }
    return [...PUBLIC_BUILTIN_BUNDLES];
}
