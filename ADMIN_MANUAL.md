# 🔴 RED - Manual del Administrador (Node Ops v126.6.0)

Este manual está dirigido a operadores de nodos, desarrolladores e integradores que deseen desplegar, mantener o extender la infraestructura de RED v126.6.0, con soporte para interconexión P2P Web $\leftrightarrow$ Mobile, contenedor E2E `VSE1` (`X25519 + HKDF-SHA256 + AES-256-GCM`), bóveda `DeviceKeyVault` (`REDENC1`), suite de Respaldo Soberano en 1 Toque, llaves biométricas universales, enrutamiento autónomo multicapa LQS, validación Proof-of-Stake / Staking, planificador LoRa TDMA con supertrama determinista, poda geoespacial Geohash en IndexedDB v2, repetidores solares autónomos ESP32-S3, autenticación Zero-Trust en loopback sin bypass, y arquitectura de eventos en tiempo real SSE unificada sin polling.

---

## 📋 Tabla de Contenidos

1. [Despliegue del Servidor de Señalización (`signaling/server.js`)](#1-despliegue-del-servidor-de-señalización-signalingserverjs)
2. [Conectividad y Hardware P2P (BLE, WiFi Direct, LoRa TDMA, SoundMesh)](#2-conectividad-y-hardware-p2p)
3. [Seguridad Zero-Trust, Socket Axum & Base de Datos Sled](#3-seguridad-zero-trust-socket-axum--base-de-datos-sled)
4. [Operación de Nodos Validadores & Staking PoS](#4-operación-de-nodos-validadores--staking-pos)
5. [API REST Axum & Eventos SSE en Tiempo Real](#5-api-rest-axum--eventos-sse-en-tiempo-real)
6. [Configuración de Guardian IA & Alertas AMBER](#6-configuración-de-guardian-ia--alertas-amber)
7. [Guía de Compilación NDK & Diagnósticos ADB](#7-guía-de-compilación-ndk--diagnósticos-adb)
8. [Despliegue de Repetidores Solares Autónomos ESP32-S3 (Heltec LoRa 32 V3)](#8-despliegue-de-repetidores-solares-autónomos-esp32-s3)
9. [Monitoreo de Telemetría TDMA & Métricas Espectrales en MeshTab](#9-monitoreo-de-telemetría-tdma--métricas-espectrales-en-meshtab)
10. [Políticas de Poda Espacial Geohash en Enrutamiento DTN](#10-políticas-de-poda-espacial-geohash-en-enrutamiento-dtn)
11. [Arquitectura del Vivarium Biocibernético 3D & Motor WebGL](#11-arquitectura-del-vivarium-biocibernético-3d--motor-webgl)

---

## 🛠️ 1. Despliegue del Servidor de Señalización (`signaling/server.js`)

El servidor de señalización actúa como coordinador ciego (*Zero-Knowledge*) para la negociación WebRTC (offers/answers e ICE Candidates) entre clientes Web SPA en PC y la App Móvil:

```bash
cd signaling
npm install
PORT=3001 node server.js
```

### Características del Servidor de Señalización v126.6.0:
- **Capacidad de Sala Ampliada:** Soporta hasta **50 pares P2P simultáneos** por sala (`roomId = sort([DID1, DID2]).join("-")`).
- **Zero-Knowledge Metadata:** No almacena ni inspecciona mensajes; solo enruta paquetes de negociación de red y relé ciego (`mesh-relay`).
- **Health Check HTTP:** Monitoreo en vivo vía `GET /health` (`status`, `uptime`, `peers`, `rooms`).
- **Nginx Reverse Proxy con SSL:**
  ```nginx
  server {
      listen 443 ssl;
      server_name signal.red.app;
      ssl_certificate /etc/letsencrypt/live/signal.red.app/fullchain.pem;
      ssl_certificate_key /etc/letsencrypt/live/signal.red.app/privkey.pem;

      location / {
          proxy_pass http://localhost:3001;
          proxy_http_version 1.1;
          proxy_set_header Upgrade $http_upgrade;
          proxy_set_header Connection "upgrade";
          proxy_set_header Host $host;
      }
  }
  ```

---

<a id="2-conectividad-y-hardware-p2p"></a>
## 🌐 2. Conectividad y Hardware P2P

### BLE Advertiser & Central Mode (Dual Addressing Android & iOS)
El dispositivo actúa como un Periférico y Central GATT simultáneo:
- **UUID de Servicio:** `00001818-0000-1000-8000-00805f9b34fb`.
- **Características:** `RED_BLE_RX_CHAR` (`00002a6e...`) y `RED_BLE_TX_CHAR` (`00002a4d...`).
- **Direccionamiento Dual:** Soporta tanto direcciones MAC de hardware estándar en Android/Linux (`AA:BB:CC:DD:EE:FF`) como identificadores UUID de CoreBluetooth en iOS (`E621E1F8-C36C-495A-93FC-0C247A3E6E5F`), garantizando interoperabilidad multiplataforma total.
- **Inmunidad a VPNs:** Opera a nivel de hardware HCI sin atravesar la pila TCP/IP de Android ni interferir con túneles VPN activos.

### WiFi Direct, LoRa TDMA & SoundMesh Ultrasonido
- **WiFi Direct:** Canal de alta velocidad para ruteo local y llamadas WebRTC.
- **LoRa TDMA Bridge:** Enlace de radio serie a 915 MHz / 868 MHz coordinado por `LoRaTdmaSchedulerEngine` con supertrama determinista de 2000 ms.
- **SoundMesh:** Módem acústico en 18–20 kHz BFSK para transmisión por altavoz cuando la radio RF esté deshabilitada o inhibida.

---

## 🔒 3. Seguridad Zero-Trust, Socket Axum & Base de Datos Sled

### Aislamiento de Red & Autenticación de Bucle Local
Tanto en Android (`red_mobile`) como en Desktop (`red_node`), el servidor Axum se enlaza **estrictamente a Loopback `127.0.0.1:7333`**:
```rust
// red_mobile/src/lib.rs & node/src/main.rs
let addr = SocketAddr::from(([127, 0, 0, 1], 7333));
let listener = tokio::net::TcpListener::bind(addr).await?;
```
- **Zero-Trust Autenticado:** Todo endpoint local (`/api/*`) exige autenticación obligatoria mediante token criptográfico efímero de sesión (`session.token` de 64 caracteres hex) o clave derivada. Se aceptan cabeceras `X-API-Key`, `X-Red-Session-Token` o `Authorization: Bearer <token>`.
- **Mitigación Anti-Timing:** La validación de credenciales se ejecuta en tiempo constante estricto mediante `subtle::ConstantTimeEq`, evitando fugas de canal lateral.
- **CORS Restrictivo:** Prohibido `CorsLayer::permissive()`. El servidor solo admite orígenes locales explícitos (`http://localhost:*`, `http://127.0.0.1:*`, `capacitor://localhost`, `https://darckrovert.github.io`).
- **Erradicación de Bypass Loopback:** No se asume confianza por cabeceras `x-forwarded-for` forjadas en peticiones web locales.

### Base de Datos Cifrada Sled
- **Cifrado Simétrico:** Todos los árboles de datos (`identity`, `contacts`, `conversations`, `messages`, `vault`) se cifran con **AES-256-GCM**.
- **Validación al Arranque (`try_get_identity`):** Si la base de datos ya contiene una identidad previa y la clave simétrica derivada del PIN no puede desencriptarla, el nodo aborta inmediatamente con un error fatal (`FATAL: Storage decryption failed — Incorrect PIN / Master Password`), impidiendo la creación de identidades efímeras fraudulentas.
- **Cero Texto Plano:** Los PINs de desbloqueo, pánico y señuelo nunca se almacenan en texto plano en `localStorage`. En entornos nativos residen en hardware TEE (Android Keystore), y en web se verifican mediante hashes criptográficos derivados con salts por instancia.

---

## 📊 4. Operación de Nodos Validadores & Staking PoS

RED incorpora una cadena de bloques ligera para consenso y registro de reputación:
- **Validación de Bloques:** Los validadores seleccionan líderes mediante Proof-of-Stake determinista.
- **Stake Mínimo:** Requiere un stake mínimo de `100.0 RED` para participar en la propuesta de bloques.
- **Mempool:** Transacciones de registro de identidad y transferencias de valor verificadas con firmas Ed25519.

---

## 📡 5. API REST Axum & Eventos SSE en Tiempo Real

El nodo expone los siguientes endpoints esenciales en `http://127.0.0.1:7333`:

| Método | Endpoint | Descripción |
|---|---|---|
| `GET` | `/api/status` | Estado de inicialización, peers conectados y altura de cadena |
| `GET` | `/api/identity` | Hash de identidad soberana y clave pública |
| `GET` | `/api/events` | Flujo Server-Sent Events (mensajes entrantes, telemetría) |
| `POST` | `/api/messages/send` | Envío de mensajes cifrados a través de la malla |
| `POST` | `/api/mesh/receive` | Inyección de paquetes crudos recibidos por antenas físicas |
| `GET` | `/api/contacts` | Directorio de contactos verificados |
| `POST` | `/api/beacon/sos` | Emisión prioritaria de baliza de socorro |

---

## 🧠 6. Configuración de Guardian IA & Alertas AMBER

- **Filtro de Seguridad:** El motor `guardianEngine.ts` evalúa los mensajes entrantes contra vectores de inyección y ataques de manipulación semántica mediante cálculo de distancia de Hamming de 64 bits.
- **Alertas Prioritarias:** Las alertas AMBER y balizas de triaje START se procesan en un canal de eventos prioritario con retransmisión obligatoria (TTL = 7 saltos).

---

## 🛠️ 7. Guía de Compilación NDK & Diagnósticos ADB

### Compilación con Cargo NDK & Gradle
```bash
# Compilar bibliotecas nativas ARM64 para Android
cd red_mobile
cargo ndk -t arm64-v8a -o ../client/app/android/app/src/main/jniLibs build --release

# Compilar APK de Release
cd ../client/app/android
./gradlew assembleRelease
```

### Comandos de Diagnóstico ADB
```bash
# Inspeccionar logs del nodo Rust y Capacitor en tiempo real
adb logcat -s RedNodePlugin:V Capacitor:V chromium:V

# Verificar el estado del servicio en primer plano
adb shell dumpsys activity services f.red.app

# Probar reinicio limpio del proceso
adb shell am force-stop f.red.app
adb shell am start -n f.red.app/.MainActivity
```

---

<a id="8-despliegue-de-repetidores-solares-autonomos-esp32-s3"></a>
## ☀️ 8. Despliegue de Repetidores Solares Autónomos ESP32-S3

Los repetidores autónomos de campo (`firmware/esp32-repeater/`) proporcionan cobertura de radio LoRa persistente en zonas agrestes o urbanas sin red eléctrica.

### Lista de Materiales (BOM ~$15-20 USD):
- **Placa de Desarrollo:** Heltec WiFi LoRa 32 V3 (ESP32-S3 + Semtech SX1262).
- **Batería:** Celda Li-Ion 18650 de 3.7V / 3500 mAh con terminales JST 1.25mm.
- **Panel Solar:** Panel monocristalino de 5V / 10W (~150×250 mm).
- **Controlador de Carga:** Módulo TP4056 con protección de sobre-descarga (<3.0V).
- **Gabinete:** Caja estanca IP66/IP67 con pasacables de goma.
- **Antena:** Antena colineal omnidireccional de 915 MHz / 868 MHz (+3 a +5 dBi).

### Compilación y Flasheo con PlatformIO:
```bash
cd firmware/esp32-repeater
pio run -e heltec_wifi_lora_32_v3
pio run -e heltec_wifi_lora_32_v3 -t upload
```

### Reglas Críticas de Hardware:
1. **Pines SPI SX1262:** La placa Heltec V3 asigna pines dedicados: `SCK=9, MISO=11, MOSI=10, NSS=8`. El firmware ejecuta explícitamente `SPI.begin(9, 11, 10, 8)` antes de inicializar la radio para prevenir el error `CHIP_NOT_FOUND (-2)`.
2. **Voltaje TCXO:** El oscilador a cristal compensado por temperatura (TCXO) requiere `1.8V` en `radio.begin(..., 8, 1.8)`. Si se omite, el sintetizador de frecuencia no engancha.
3. **Consumo Centinela:** La frecuencia del microcontrolador se fija en 80 MHz (`setCpuFrequencyMhz(80)`), manteniendo el consumo en escucha continua por debajo de **12 mA**. Una batería 18650 estándar ofrece más de 12 días de autonomía sin sol.

---

<a id="9-monitoreo-de-telemetria-tdma--metricas-espectrales-en-meshtab"></a>
## 📈 9. Monitoreo de Telemetría TDMA & Métricas Espectrales en MeshTab

En la interfaz de usuario de RED (*Ajustes $\rightarrow$ Red Mesh*), los operadores pueden monitorear el comportamiento del espectro en tiempo real:

- **Slot Activo:** Indica la ranura actual en la supertrama (0 a 9). Cada slot dura exactamente 200 ms.
- **Slot Asignado:** Muestra el slot determinista calculado para el nodo local (`FNV-1a(nodeId) % 8`).
- **Contador de Colisiones:** Registra intentos de transmisión abortados por interferencia en canal.
- **Bypass de Emergencia SOS:** El planificador activa la transmisión instantánea (Slot 9 override) cuando se detecta un paquete con nivel de prioridad $\ge 9$.

---

<a id="10-politicas-de-poda-espacial-geohash-en-enrutamiento-dtn"></a>
## 🗺️ 10. Políticas de Poda Espacial Geohash en Enrutamiento DTN

Para optimizar el almacenamiento y el ancho de banda en redes desconectadas:

1. **Indexación:** Todo paquete guardado en cola DTN almacena su `targetGeohash` en el almacén de objetos `dtnStorage` (IndexedDB v2).
2. **Granularidad:**
   - **Longitud 4 (~39 km):** Utilizada para enrutamiento regional interurbano y filtrado de huellas satelitales LEO.
   - **Longitud 6 (~1.2 km):** Utilizada para distribución táctica local en el área de operaciones.
3. **Criterio de Aceptación:** Las mulas móviles descartan paquetes cuyo prefijo Geohash de destino no coincida con los primeros caracteres de su vector de desplazamiento planeado (`GeohashSpatialRouting.shouldCarrierAcceptPacket`).

---

<a id="11-arquitectura-del-vivarium-biocibernético-3d--motor-webgl"></a>
## 🧠 11. Arquitectura del Vivarium Biocibernético 3D & Motor WebGL

El **Vivarium Biocibernético 3D** (`Vivarium3DEngine.ts`) opera como un entorno de simulación física y gemelo digital táctico desacoplado del hilo principal de JavaScript:

### Componentes Clave:
1. **Motor Gráfico WebGL (`Three.js`):**
   - **Render Loop Adaptativo:** Utiliza `requestAnimationFrame` condicionado por un sentinel de visibilidad de componente (`isActive`). Si la ventana modal se cierra o minimiza, el bucle se detiene inmediatamente liberando ciclos de GPU.
   - **Purga Recursiva de Memoria (`dispose()`):** Implementa el desensamblado forzado de geometrías (`geometry.dispose()`), texturas y materiales (`material.dispose()`) tanto para `Mesh`, como para `LineLoop` (Rejilla MEC), `LineSegments` (rayos y retículas) y `Points` (partículas), garantizando 0 fugas de memoria en cambios de vista.
2. **Suelo Entorrinal Multiescala (`EntorhinalGridFloor3D.ts`):**
   - Estructura procedural basada en las 4 razones de escala geométrica biológica de células de rejilla MEC ($\lambda_1=1.0, \lambda_2=1.42, \lambda_3=2.02, \lambda_4=2.87$).
   - Detección de paso por picos de disparo (firing fields) mediante coordenadas euclidianas $(x, z)$ con simetría de $60^\circ$ e iluminación estocástica de vértices.
3. **Cinemática Kuramoto-Matsuoka de 6 Patas (`HexapodBody3D.ts`):**
   - Cinemática directa e inversa de 3 articulaciones por pata: Coxa (eje yaw), Fémur (eje pitch) y Tibia (eje pitch).
   - Coordinación de Trípode A (L1, R2, L3) y Trípode B (R1, L2, R3) con desfase exacto de $\pi$ radianes ($180^\circ$).
4. **Resiliencia en Dispositivos Móviles de Bajo Consumo:**
   - Shaders simplificados (`MeshBasicMaterial` / `MeshLambertMaterial`) sin sombras proyectadas en tiempo real para mantener 60 FPS estables en GPUs PowerVR GE8320 (MediaTek Helio G37) y Mali-G52.
   - Límite perimétrico de arena a radio de 16.8 metros con reflexión azimutal de entidades para evitar desbordamientos de coordenadas de coma flotante.
