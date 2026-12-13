# PROYECTO RED v126.4.2

Fecha: 2026-12-13

## Mejoras y Correcciones
- **RedSDK `media.scanBarcode` (`RedSDKBridge.ts`):** AÃ±adido visor overlay con botÃ³n explÃ­cito `Cancelar / Entrada manual`, interceptor LIFO en `BackHandlerRegistry` y `BarcodeScanner.stopScan({ resolveScan: true })` + `Promise.race` para resolver de inmediato al cancelar con el botÃ³n AtrÃ¡s o el botÃ³n en pantalla y restaurar el WebView.
- **VerificaciÃ³n de integridad:** Paridad SHA-256 verificada para `red-v126.4.2-release.apk` (`C5EEC95D1598400584B8C774D9DDB8F815E15BBE9867408C67A4F98B81CF57BA`).
