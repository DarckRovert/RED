/**
 * RedSDKTypes.ts — RED Sovereign Mesh Mini-App Runtime & SDK Specification
 * 
 * Defines the cryptographic types, IPC postMessage protocol, permission scopes,
 * manifest schema, and multi-rail payment request structures for embedded Mini-Apps.
 */

export type RedPermissionScope = 
    | 'identity'        // Read public DID, nickname, verify & sign data
    | 'mesh_pubsub'     // Broadcast and subscribe to real-time mesh topics
    | 'mesh_direct'     // Send targeted P2P messages to a specific peer DID
    | 'payments'        // Initiate multi-rail checkout requests (PayPal, Web3 USDT, Lightning, Vouchers)
    | 'storage'         // Access isolated, encrypted persistent storage (Key-Value)
    | 'ai'              // Query local quantized offline neural AI models
    | 'sensors'         // Read GPS coordinates, barometer, and device orientation
    | 'camera'          // Capture compressed photos or scan barcodes/QR codes via parent bridge
    | 'microphone'      // Capture self-contained audio windows via parent bridge
    | 'clipboard';      // Read/write text to system clipboard

export type RedAppCategory = 'market' | 'utility' | 'emergency' | 'games' | 'media' | 'social';

export interface RedAppManifest {
    id: string;                         // Unique App ID (e.g., 'org.redmesh.bazaar')
    name: string;                       // Display name
    version: string;                    // Semantic version (e.g., '1.0.0')
    description: string;                // Short description
    author: {
        name: string;
        did: string;                    // Author's sovereign DID
        website?: string;
    };
    icon: string;                       // Emoji or Base64 data URL
    category: RedAppCategory;
    permissions: RedPermissionScope[];  // Required permissions
    entryPoint: string;                 // Relative path (usually 'index.html')
    distribution?: 'public' | 'corporate-vs';
    exportable?: boolean;
    bundleHash?: string;                // BLAKE3 / SHA-256 integrity hash
    signature?: string;                 // Ed25519 author signature
    createdAt: number;                  // Timestamp
    updatedAt: number;                  // Timestamp
}

export interface RedAppBundle {
    manifest: RedAppManifest;
    files: Record<string, string>;      // path -> content (text or Base64 data URL)
}

export type PaymentRail = 'web3_usdt' | 'fiat_local' | 'paypal' | 'stripe' | 'lightning' | 'offgrid_voucher';

export interface FiatPaymentChannel {
    type: 'yape' | 'plin' | 'paypal' | 'pix' | 'bizum' | 'custom';
    identifier: string;          // Número telefónico, email o alias
    beneficiaryName?: string;    // Titular registrado en la app bancaria
    qrDataUrl?: string;          // Imagen Base64 del código QR para escaneo directo
    instructions?: string;       // Instrucciones adicionales para el comprador
}

export interface SovereignPaymentPassport {
    evmAddress?: string;          // 0x... en Polygon (ChainId 137) o Base (ChainId 8453)
    preferredChainId?: number;    // 137 (Polygon PoS) | 8453 (Base)
    fiatType?: 'yape' | 'plin' | 'paypal' | 'pix' | 'bizum' | 'custom';
    fiatIdentifier?: string;
    fiatBeneficiaryName?: string;
    fiatQrDataUrl?: string;
    fiatChannels?: FiatPaymentChannel[];
    lightningAddress?: string;    // usuario@dominio.com o LNURL
    acceptsVouchers: boolean;     // Acepta trueque con vales off-grid RED
    isPublicOnMesh: boolean;      // Compartir con nodos vecinos en el directorio de la malla
    updatedAt?: number;
}

export interface PaymentIntentRequest {
    title: string;
    description: string;
    amount: number;
    currency: 'USD' | 'EUR' | 'BRL' | 'MXN' | 'SAT' | 'CREDITS';
    merchant: {
        name: string;
        did: string;
        paypalUsername?: string;        // e.g. 'juanperez' -> paypal.me/juanperez/10USD
        stripeAccountId?: string;       // Stripe Connect / Payment Link
        evmAddress?: string;            // 0x... EVM address for USDT/USDC (Polygon/Base)
        lightningAddress?: string;      // e.g. user@getalby.com or LNURL
        pixKey?: string;                // Pix Key for Brazil
        fiatType?: 'yape' | 'plin' | 'paypal' | 'pix' | 'bizum' | 'custom';
        fiatIdentifier?: string;
        fiatBeneficiaryName?: string;
        fiatQrDataUrl?: string;
        fiatChannels?: FiatPaymentChannel[];
        paymentPassport?: SovereignPaymentPassport;
    };
    supportedRails?: PaymentRail[];
}

export interface PaymentReceipt {
    success: boolean;
    rail: PaymentRail;
    transactionId: string;
    amount: number;
    currency: string;
    timestamp: number;
    merchantDid: string;
    buyerDid: string;
    signature?: string;
    details?: Record<string, any>;
}

/**
 * IPC Wire Protocol over window.postMessage
 */
export type RedIPCMessageType = 
    | 'RED_SDK_INIT'
    | 'RED_SDK_INIT_ACK'
    | 'RED_SDK_REQUEST'
    | 'RED_SDK_RESPONSE'
    | 'RED_SDK_EVENT';

export interface RedIPCRequest<T = any> {
    channel: 'RED_SDK';
    type: 'RED_SDK_REQUEST';
    requestId: string;
    appId: string;
    method: string;                     // e.g., 'identity.getProfile', 'payments.requestPayment'
    params?: T;
}

export interface RedIPCResponse<T = any> {
    channel: 'RED_SDK';
    type: 'RED_SDK_RESPONSE';
    requestId: string;
    appId: string;
    success: boolean;
    data?: T;
    error?: string;
}

export interface RedIPCEvent<T = any> {
    channel: 'RED_SDK';
    type: 'RED_SDK_EVENT';
    appId: string;
    eventName: string;                  // e.g., 'mesh.message', 'theme.change'
    payload: T;
}

export interface LiveVisionOverlayBox {
    bbox: [number, number, number, number];
    label?: string;
    color?: string;
    score?: number;
}

export interface LiveVisionSessionConfig {
    title?: string;
    modes?: { id: string; label: string }[];
    defaultMode?: string;
    enableAudio?: boolean;
    defaultFacingMode?: 'environment' | 'user';
}

export interface LiveVisionTurnPayload {
    imageBase64: string;
    width: number;
    height: number;
    audioBase64?: string;
    audioFilename?: string;
    prompt: string;
    mode: string;
    timestamp: number;
}

export interface LiveVisionStateUpdate {
    status?: 'idle' | 'analyzing' | 'error';
    answer?: string;
    transcript?: string;
    overlays?: LiveVisionOverlayBox[];
    latencyMs?: number;
    speak?: boolean;
    lang?: string;
}
