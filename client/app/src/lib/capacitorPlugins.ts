import { registerPlugin } from '@capacitor/core';

/**
 * Singletons de plugins nativos Capacitor.
 * Evita las 20+ llamadas duplicadas a registerPlugin(...) que producen:
 * `Capacitor plugin "RedNode" already registered. Cannot register plugins twice.`
 */
export const RedNodePlugin = registerPlugin<any>('RedNode');
export const RedShieldPlugin = registerPlugin<any>('RedShield');
export const RedDisguisePlugin = registerPlugin<any>('RedDisguise');
export const PrivacyScreenPlugin = registerPlugin<any>('PrivacyScreen');
