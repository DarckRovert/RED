/**
 * editionCatalog.ts — Catálogo Oficial de Mini-Apps por Edición de RED
 *
 * Separa estrictamente la Edición Pública ("public", 4 MiniApps públicas)
 * de la Edición Corporativa ("vs", 4 MiniApps corporativas V&S + 4 públicas).
 */

import { RedAppBundle } from './RedSDKTypes';
import { bazaarAppBundle } from './builtin/bazaarApp';
import { meshWikiAppBundle } from './builtin/meshWikiApp';
import { p2pBattleshipAppBundle } from './builtin/p2pBattleshipApp';
import { biocyberneticHabitatAppBundle } from './builtin/biocyberneticHabitatApp';
import {
    CORPORATE_EDITION_ID,
    CORPORATE_EDITION_META,
    CORPORATE_MINIAPP_BUNDLES,
    type CorporateEditionMeta,
} from './corporate';

export type RedEditionId = 'public' | 'vs';

export const RED_EDITION: RedEditionId =
    process.env.NEXT_PUBLIC_RED_EDITION === 'vs' || CORPORATE_EDITION_ID === 'vs'
        ? 'vs'
        : 'public';

export const INCLUDE_PUBLIC_APPS: boolean =
    process.env.NEXT_PUBLIC_RED_INCLUDE_PUBLIC_APPS !== 'false';

export const PUBLIC_BUILTIN_BUNDLES: RedAppBundle[] = [
    bazaarAppBundle,
    meshWikiAppBundle,
    p2pBattleshipAppBundle,
    biocyberneticHabitatAppBundle,
];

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
