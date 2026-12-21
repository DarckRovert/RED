/**
 * RedAppRegistry.ts — Sovereign Mini-App Registry & Persistent Catalog
 * 
 * Manages installed Mini-Apps, permissions granted per app, and initializes built-in dApps.
 */

import { RedAppManifest, RedAppBundle, RedPermissionScope } from './RedSDKTypes';
import { getActiveBuiltinBundles } from './editionCatalog';

export interface InstalledAppEntry {
    manifest: RedAppManifest;
    bundle: RedAppBundle;
    installedAt: number;
    lastOpenedAt: number;
    grantedPermissions: RedPermissionScope[];
    isBuiltin: boolean;
}

const STORAGE_KEY = 'red_installed_miniapps_v1';
const PERMISSIONS_STORAGE_KEY = 'red_app_granted_permissions_v1';

export class RedAppRegistry {
    private static instance: RedAppRegistry | null = null;
    private apps: Map<string, InstalledAppEntry> = new Map();

    private constructor() {
        this.loadFromStorage();
        this.ensureBuiltinApps();
    }

    public static getInstance(): RedAppRegistry {
        if (!RedAppRegistry.instance) {
            RedAppRegistry.instance = new RedAppRegistry();
        }
        return RedAppRegistry.instance;
    }

    private loadFromStorage() {
        if (typeof window === 'undefined') return;
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const list = JSON.parse(raw) as InstalledAppEntry[];
                list.forEach(entry => this.apps.set(entry.manifest.id, entry));
            }
        } catch (e) {
            console.error("[RedAppRegistry] Error loading apps from storage:", e);
        }
    }

    private saveToStorage() {
        if (typeof window === 'undefined') return;
        try {
            const list = Array.from(this.apps.values());
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        } catch (e) {
            console.error("[RedAppRegistry] Error saving apps to storage:", e);
        }
    }

    private ensureBuiltinApps() {
        const builtins: RedAppBundle[] = getActiveBuiltinBundles();
        const activeIds = new Set(builtins.map(b => b.manifest.id));

        // Purgar builtins heredados que no pertenecen a la edición activa (preservando soberanas del usuario)
        for (const [id, entry] of Array.from(this.apps.entries())) {
            if (entry.isBuiltin && !activeIds.has(id)) {
                this.apps.delete(id);
            }
        }

        builtins.forEach(bundle => {
            const existing = this.apps.get(bundle.manifest.id);
            if (!existing) {
                this.apps.set(bundle.manifest.id, {
                    manifest: bundle.manifest,
                    bundle,
                    installedAt: Date.now(),
                    lastOpenedAt: Date.now(),
                    grantedPermissions: bundle.manifest.permissions,
                    isBuiltin: true,
                });
            } else {
                // Update bundle content while granting newly added manifest permissions unless explicitly revoked
                const revoked = new Set<string>((existing as any).revokedPermissions || []);
                const mergedPerms = bundle.manifest.permissions.filter(p => !revoked.has(p));
                existing.manifest = bundle.manifest;
                existing.bundle = bundle;
                existing.grantedPermissions = mergedPerms;
                existing.isBuiltin = true;
            }
        });
        this.saveToStorage();
    }

    public getAllApps(): InstalledAppEntry[] {
        return Array.from(this.apps.values()).sort((a, b) => {
            const aCorp = a.manifest.distribution === 'corporate-vs' ? 1 : 0;
            const bCorp = b.manifest.distribution === 'corporate-vs' ? 1 : 0;
            if (aCorp !== bCorp) return bCorp - aCorp;
            return b.lastOpenedAt - a.lastOpenedAt;
        });
    }

    public getApp(appId: string): InstalledAppEntry | undefined {
        return this.apps.get(appId);
    }

    public installApp(bundle: RedAppBundle, grantedPermissions?: RedPermissionScope[]): InstalledAppEntry {
        const existing = this.apps.get(bundle.manifest.id);
        if (existing?.isBuiltin) {
            throw new Error(`No se puede sobrescribir la aplicación nativa '${bundle.manifest.id}'.`);
        }
        const safeManifest: RedAppManifest = {
            ...bundle.manifest,
            distribution: 'public',
            exportable: true,
        };
        const safeBundle: RedAppBundle = { ...bundle, manifest: safeManifest };
        const entry: InstalledAppEntry = {
            manifest: safeManifest,
            bundle: safeBundle,
            installedAt: Date.now(),
            lastOpenedAt: Date.now(),
            grantedPermissions: grantedPermissions || safeManifest.permissions,
            isBuiltin: false,
        };
        this.apps.set(safeManifest.id, entry);
        this.saveToStorage();
        return entry;
    }

    public uninstallApp(appId: string): boolean {
        const app = this.apps.get(appId);
        if (app?.isBuiltin) {
            console.warn("No se pueden desinstalar aplicaciones nativas del sistema.");
            return false;
        }
        const deleted = this.apps.delete(appId);
        if (deleted) this.saveToStorage();
        return deleted;
    }

    public updatePermissions(appId: string, permissions: RedPermissionScope[]) {
        const app = this.apps.get(appId);
        if (app) {
            app.grantedPermissions = permissions;
            this.saveToStorage();
        }
    }

    public touchApp(appId: string) {
        const app = this.apps.get(appId);
        if (app) {
            app.lastOpenedAt = Date.now();
            this.saveToStorage();
        }
    }

    /**
     * Exporta un bundle de aplicación en formato serializado transportable por la malla
     */
    public exportAppPackage(appId: string): string | null {
        const entry = this.apps.get(appId);
        if (!entry) return null;
        if (entry.manifest.exportable === false) {
            console.warn(`[RedAppRegistry] La Mini-App '${appId}' es corporativa no exportable.`);
            return null;
        }

        const pkg = {
            format: 'RED_APP_PACKAGE_V1',
            exportedAt: Date.now(),
            bundle: entry.bundle,
            manifest: entry.manifest
        };

        const json = JSON.stringify(pkg);
        const encoded = typeof btoa !== 'undefined' ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json).toString('base64');
        return `RED_APP_V1:${encoded}`;
    }

    /**
     * Importa y valida un paquete .redapp recibido de la malla o de un archivo
     */
    public importAppPackage(rawPackage: string): { bundle: RedAppBundle; isValid: boolean; error?: string } {
        try {
            let encoded = rawPackage.trim();
            if (encoded.startsWith('RED_APP_V1:')) {
                encoded = encoded.substring(11);
            }

            const json = typeof atob !== 'undefined' ? decodeURIComponent(escape(atob(encoded))) : Buffer.from(encoded, 'base64').toString('utf8');
            const parsed = JSON.parse(json);

            if (parsed.bundle && !parsed.bundle.files && typeof parsed.bundle.html === 'string') {
                parsed.bundle.files = { 'index.html': parsed.bundle.html };
            }
            const hasValidFiles =
                parsed.bundle &&
                parsed.bundle.files &&
                typeof parsed.bundle.files === 'object' &&
                Object.keys(parsed.bundle.files).length > 0;

            if (!parsed.bundle || !parsed.bundle.manifest || !parsed.bundle.manifest.id || !hasValidFiles) {
                return { bundle: null as any, isValid: false, error: 'Estructura de paquete inválida o manifiesto corrupto.' };
            }

            const manifest: RedAppManifest = parsed.bundle.manifest;
            if (!manifest.name || !manifest.version) {
                return { bundle: null as any, isValid: false, error: 'El manifiesto no especifica nombre o versión.' };
            }

            const ID_REGEX = /^[a-zA-Z0-9_.-]{3,64}$/;
            const SEMVER_REGEX = /^\d+\.\d+\.\d+/;

            if (!ID_REGEX.test(manifest.id)) {
                return { bundle: null as any, isValid: false, error: 'El identificador de la aplicación debe ser alfanumérico (3-64 caracteres).' };
            }

            if (!SEMVER_REGEX.test(manifest.version)) {
                return { bundle: null as any, isValid: false, error: 'La versión de la aplicación debe seguir el formato SemVer (ej: 1.0.0).' };
            }

            const safeManifest: RedAppManifest = {
                ...manifest,
                distribution: 'public',
                exportable: true,
            };
            return {
                bundle: { ...parsed.bundle, manifest: safeManifest },
                isValid: true
            };
        } catch (e: any) {
            return {
                bundle: null as any,
                isValid: false,
                error: e.message || 'Error al decodificar paquete de aplicación.'
            };
        }
    }
}

export const redAppRegistry = RedAppRegistry.getInstance();
