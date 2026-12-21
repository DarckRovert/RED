#!/usr/bin/env node
/**
 * Verification tests for RedSDK Media Capture, Outbox Queue & Live Vision Overlay
 */

'use strict';

const fs = require('fs');
const path = require('path');

const APP_SRC = path.resolve(__dirname, '..', 'src');

function readRel(rel) {
    return fs.readFileSync(path.join(APP_SRC, rel), 'utf8');
}

function assert(cond, msg) {
    if (!cond) {
        console.error(`FAIL: ${msg}`);
        process.exit(1);
    }
    console.log(`PASS: ${msg}`);
}

const typesSrc = readRel('lib/miniapp/RedSDKTypes.ts');
const bundleSrc = readRel('lib/miniapp/RedAppBundleEngine.ts');
const bridgeSrc = readRel('lib/miniapp/RedSDKBridge.ts');
const modalSrc = readRel('components/miniapp/LiveVisionSessionModal.tsx');
const containerSrc = readRel('components/miniapp/MiniAppContainerModal.tsx');

assert(typesSrc.includes("'microphone'"), "RedSDKTypes declares 'microphone' permission scope");
assert(typesSrc.includes('LiveVisionSessionConfig'), 'RedSDKTypes exports LiveVisionSessionConfig');
assert(typesSrc.includes('LiveVisionTurnPayload'), 'RedSDKTypes exports LiveVisionTurnPayload');
assert(typesSrc.includes('LiveVisionStateUpdate'), 'RedSDKTypes exports LiveVisionStateUpdate');

assert(bundleSrc.includes('startAudioCapture'), 'RedAppBundleEngine exposes media.startAudioCapture');
assert(bundleSrc.includes('stopAudioCapture'), 'RedAppBundleEngine exposes media.stopAudioCapture');
assert(bundleSrc.includes('pickFile'), 'RedAppBundleEngine exposes media.pickFile');
assert(bundleSrc.includes('openLiveVisionSession'), 'RedAppBundleEngine exposes media.openLiveVisionSession');
assert(bundleSrc.includes('outboxPush'), 'RedAppBundleEngine exposes storage.outboxPush');

assert(bridgeSrc.includes("case 'media.startAudioCapture'"), 'RedSDKBridge handles media.startAudioCapture');
assert(bridgeSrc.includes("case 'media.stopAudioCapture'"), 'RedSDKBridge handles media.stopAudioCapture');
assert(bridgeSrc.includes("case 'media.pickFile'"), 'RedSDKBridge handles media.pickFile');
assert(bridgeSrc.includes("case 'media.openLiveVisionSession'"), 'RedSDKBridge handles media.openLiveVisionSession');
assert(bridgeSrc.includes("case 'storage.outboxPush'"), 'RedSDKBridge handles storage.outboxPush');
assert(bridgeSrc.includes('red_miniapp_outbox_v1'), 'RedSDKBridge uses Host Shell IndexedDB outbox');

assert(modalSrc.includes('LiveVisionSessionModal'), 'LiveVisionSessionModal component exists');
assert(modalSrc.includes('BackHandlerRegistry'), 'LiveVisionSessionModal hooks BackHandlerRegistry');
assert(modalSrc.includes('abortVoiceRef'), 'LiveVisionSessionModal prevents phantom turn on stopStreams');
assert(bundleSrc.includes("method === 'mesh.rpc'"), 'RedAppBundleEngine dynamically scales mesh.rpc timeout');
assert(bundleSrc.includes('signerPublicKey: publicKey'), 'RedAppBundleEngine maps publicKey to signerPublicKey');
assert(bundleSrc.includes("call('media.stopAudioCapture', {}).finally("), 'RedAppBundleEngine clears media.audioChunk in stopAudioCapture.finally after flush');
assert(bundleSrc.includes("call('media.closeLiveVisionSession', {}).finally("), 'RedAppBundleEngine clears vision listeners in closeLiveVisionSession.finally');
const rpcCapMatch = bridgeSrc.match(/Math\.min\((\d+),\s*Number\(params\?\.timeoutMs/);
assert(rpcCapMatch && Number(rpcCapMatch[1]) >= 90000, 'RedSDKBridge allows mesh.rpc timeouts up to at least 90s');
assert(bridgeSrc.includes('stoppingRecorder'), 'RedSDKBridge matches audioStopFlushResolver to active recorder');
assert(bridgeSrc.includes('tx.onabort'), 'RedSDKBridge handles IndexedDB tx.onabort');
assert(containerSrc.includes('setLiveVisionHandler'), 'MiniAppContainerModal binds setLiveVisionHandler');
assert(containerSrc.includes('<LiveVisionSessionModal'), 'MiniAppContainerModal renders LiveVisionSessionModal');
assert(containerSrc.includes('bridge.resetSession()'), 'MiniAppContainerModal resets active bridge session on reload');

const localCfgPath = path.join(__dirname, '..', '..', '..', '.release-integrity.local.json');
const forbidden = fs.existsSync(localCfgPath)
    ? (JSON.parse(fs.readFileSync(localCfgPath, 'utf8')).privatePatterns || []).map(p => String(p).toLowerCase())
    : [];
for (const [label, src] of [
    ['RedSDKTypes.ts', typesSrc],
    ['RedAppBundleEngine.ts', bundleSrc],
    ['RedSDKBridge.ts', bridgeSrc],
    ['LiveVisionSessionModal.tsx', modalSrc],
    ['MiniAppContainerModal.tsx', containerSrc],
]) {
    const low = src.toLowerCase();
    for (const bad of forbidden) {
        assert(!low.includes(bad), `${label} contains no forbidden brand token '${bad}'`);
    }
}

console.log('\nALL_REDSDK_MEDIA_OUTBOX_TESTS_PASSED');
