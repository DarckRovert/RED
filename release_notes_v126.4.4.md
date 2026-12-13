# PROYECTO RED v126.4.4

Fecha: 2026-12-13

## Mejoras y Correcciones
- **Tablet Android 15 (`AuthWall.tsx`, `MainActivity.java`, `DigitalContractGateModal.tsx`, `globals.css`):** Blindaje `isNativeRef` en `handleResize`, desactivación de `setAlgorithmicDarkeningAllowed(false)` en API 33+, serialización de diálogos de permisos en `onResume()`, limpieza condicional del escáner y mejora de contraste/centrado adaptable en teclado numérico para evitar oscurecimiento o saltos de layout.
- **Hub de Mini-Apps móvil (`SovereignAppStoreModal.tsx`, `MiniAppContainerModal.tsx`, `UniversalCheckoutModal.tsx`):** Vista edge-to-edge `100dvh` en `< 640px`, cabecera compacta sin aplastamiento, pestañas horizontales con scroll fluido, conmutador vertical `Editor / Vista Previa` en Creador móvil y ordenamiento prioritario de Mini-Apps corporativas.
- **Shell móvil y tablet (`StatusHeader.tsx`, `SidebarHeader.tsx`, `Sidebar.tsx`, `StoriesBar.tsx`, `TacticalCommandCenter.tsx`, `FamiliarSettingsView.tsx`, `StatusView.tsx`, `WorkspaceScreens.tsx`):** Etiquetas compactas (`OLED`/`NVG`/`SOLAR`/`ECO`) en `< 440px`, ocultamiento del FAB cuando no hay chats, corrección de recorte en `Mi Historia`, acceso directo a Mini-Apps en C4ISR y padding seguro `--safe-top` / `--safe-bottom`.
- **Verificación de integridad:** Paridad SHA-256 verificada para `red-v126.4.4-release.apk` (`6A4F9A765F1CCCC463692755F376F6B79FEBC5BD24C78012F91876FFDEFD785D`).
