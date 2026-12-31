/**
 * Test Suite: WebRTC SDP m-line Stability, Multi-Rail Deduplication & Glare Resilience
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('================================================================================');
console.log('INICIANDO TEST: ESTABILIDAD SDP WEBRTC, DEDUP MULTI-RAIL Y ANTI-GLARE');
console.log('================================================================================\n');

const targetFile = path.join(__dirname, '../src/lib/mesh/wifiDirectTransport.ts');
const src = fs.readFileSync(targetFile, 'utf-8');

let passed = 0;
let total = 0;

async function runTest(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`     Error: ${err.message}`);
  }
}

(async () => {
  await runTest('Deduplication maps exist and are cleared on cleanupPeer and disconnect', () => {
    assert(src.includes('private lastRemoteOfferSdp: Map<string, string> = new Map();'));
    assert(src.includes('private lastRemoteAnswerSdp: Map<string, string> = new Map();'));
    assert(src.includes('this.lastRemoteOfferSdp.delete(peerId);'));
    assert(src.includes('this.lastRemoteAnswerSdp.delete(peerId);'));
    assert(src.includes('this.lastRemoteOfferSdp.clear();'));
    assert(src.includes('this.lastRemoteAnswerSdp.clear();'));
    assert(src.includes('this.isMakingOffer.clear();'));
  });

  await runTest('reconnect() delegates guarded ICE restart to createOffer(peerId, true)', () => {
    const start = src.indexOf('public async reconnect(');
    const end = src.indexOf('private scheduleReconnect()', start);
    assert(start > -1 && end > start);
    const block = src.slice(start, end);
    assert(block.includes("pc.signalingState === 'stable'"));
    assert(block.includes('!this.isMakingOffer.get(peerId)'));
    assert(block.includes('await this.createOffer(peerId, true);'));
    assert(!block.includes('pc.createOffer('), 'reconnect() must not bypass createOffer()');
    assert(!block.includes('pc.setLocalDescription('), 'reconnect() must not call setLocalDescription directly');
  });

  await runTest('restartAllIce() requires stable state and no in-flight offer', () => {
    const start = src.indexOf('public restartAllIce(): void');
    const end = src.indexOf('public async createOffer(', start);
    assert(start > -1 && end > start);
    const block = src.slice(start, end);
    assert(block.includes("pc.signalingState === 'stable' && !this.isMakingOffer.get(peerId)"));
  });

  await runTest('createOffer() guards re-entrancy, signalingState, and SCTP DataChannel m-line creation', () => {
    const start = src.indexOf('public async createOffer(');
    const end = src.indexOf('private async handleOffer(', start);
    assert(start > -1 && end > start);
    const block = src.slice(start, end);
    assert(block.includes('if (this.isMakingOffer.get(peerId)) return;'));
    assert(block.includes("if (pc.signalingState !== 'stable') return;"));
    assert(block.includes('!pc.localDescription &&'));
    assert(block.includes('!pc.remoteDescription'));
    assert(block.includes("if (this.peerConnections.get(peerId) !== pc || pc.signalingState !== 'stable') return;"));
  });

  await runTest('handleOffer() deduplicates multi-rail SDP and guards have-remote-offer before answer', () => {
    const start = src.indexOf('private async handleOffer(');
    const end = src.indexOf('private async handleAnswer(', start);
    assert(start > -1 && end > start);
    const block = src.slice(start, end);
    assert(block.includes('this.lastRemoteOfferSdp.get(peerId) === sdp.sdp'));
    assert(block.includes('this.lastRemoteOfferSdp.set(peerId, sdp.sdp);'));
    assert(block.includes('this.lastRemoteOfferSdp.delete(peerId);'));
    assert(block.includes("pc.signalingState !== 'have-remote-offer'"));
  });

  await runTest('handleAnswer() requires have-local-offer and deduplicates multi-rail SDP', () => {
    const start = src.indexOf('private async handleAnswer(');
    const end = src.indexOf('private async handleIceCandidate(', start);
    assert(start > -1 && end > start);
    const block = src.slice(start, end);
    assert(block.includes("pc.signalingState !== 'have-local-offer'"));
    assert(block.includes('this.lastRemoteAnswerSdp.get(peerId) === sdp.sdp'));
    assert(block.includes('this.lastRemoteAnswerSdp.set(peerId, sdp.sdp);'));
    assert(block.includes('this.lastRemoteAnswerSdp.delete(peerId);'));
  });

  await runTest('Behavioral simulation: multi-rail dup offers/answers, non-stable drop, retry after failure, ICE restart keeps SCTP m-line', async () => {
    const makePc = () => ({
      signalingState: 'stable',
      localDescription: null,
      remoteDescription: null,
      dataChannelCreates: 0,
      setRemoteCalls: 0,
      setLocalCalls: 0,
      failNextSetRemote: false,
      createDataChannel() {
        this.dataChannelCreates++;
        return { readyState: 'open', close() {} };
      },
      async createOffer() {
        return { type: 'offer', sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' };
      },
      async createAnswer() {
        return { type: 'answer', sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP answer\r\n' };
      },
      async setLocalDescription(desc) {
        this.setLocalCalls++;
        if (desc.type === 'rollback') {
          this.signalingState = 'stable';
          return;
        }
        this.localDescription = desc;
        this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
      },
      async setRemoteDescription(desc) {
        this.setRemoteCalls++;
        if (this.failNextSetRemote) {
          this.failNextSetRemote = false;
          throw new Error('transient SDP error');
        }
        this.remoteDescription = desc;
        this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
      },
    });

    const state = {
      isMakingOffer: new Map(),
      lastRemoteOfferSdp: new Map(),
      lastRemoteAnswerSdp: new Map(),
      dataChannels: new Map(),
      peerConnections: new Map(),
    };

    const peerId = 'did:red:peer_a';
    const pc = makePc();
    state.peerConnections.set(peerId, pc);

    async function simCreateOffer(id) {
      if (state.isMakingOffer.get(id)) return false;
      state.isMakingOffer.set(id, true);
      try {
        const conn = state.peerConnections.get(id);
        if (!conn || conn.signalingState !== 'stable') return false;
        const existing = state.dataChannels.get(id);
        if (!existing || (existing.readyState === 'closed' && !conn.localDescription && !conn.remoteDescription)) {
          state.dataChannels.set(id, conn.createDataChannel());
        }
        const offer = await conn.createOffer();
        if (state.peerConnections.get(id) !== conn || conn.signalingState !== 'stable') return false;
        await conn.setLocalDescription(offer);
        return true;
      } finally {
        state.isMakingOffer.set(id, false);
      }
    }

    async function simHandleAnswer(id, sdp) {
      let cached = false;
      try {
        const conn = state.peerConnections.get(id);
        if (!conn || conn.signalingState !== 'have-local-offer') return false;
        if (sdp?.sdp && state.lastRemoteAnswerSdp.get(id) === sdp.sdp) return false;
        if (sdp?.sdp) {
          state.lastRemoteAnswerSdp.set(id, sdp.sdp);
          cached = true;
        }
        await conn.setRemoteDescription(sdp);
        return true;
      } catch {
        if (cached && sdp?.sdp && state.lastRemoteAnswerSdp.get(id) === sdp.sdp) {
          state.lastRemoteAnswerSdp.delete(id);
        }
        return false;
      }
    }

    async function simHandleOffer(id, sdp) {
      let cached = false;
      try {
        if (sdp?.sdp && state.lastRemoteOfferSdp.get(id) === sdp.sdp) return false;
        const conn = state.peerConnections.get(id);
        if (sdp?.sdp) {
          state.lastRemoteOfferSdp.set(id, sdp.sdp);
          cached = true;
        }
        await conn.setRemoteDescription(sdp);
        if (state.peerConnections.get(id) !== conn || conn.signalingState !== 'have-remote-offer') return false;
        const ans = await conn.createAnswer();
        await conn.setLocalDescription(ans);
        return true;
      } catch {
        if (cached && sdp?.sdp && state.lastRemoteOfferSdp.get(id) === sdp.sdp) {
          state.lastRemoteOfferSdp.delete(id);
        }
        return false;
      }
    }

    // 1. Initial offer creates exactly 1 DataChannel
    assert.strictEqual(await simCreateOffer(peerId), true);
    assert.strictEqual(pc.dataChannelCreates, 1);
    assert.strictEqual(pc.signalingState, 'have-local-offer');

    // 2. Second offer while not stable is ignored
    assert.strictEqual(await simCreateOffer(peerId), false);
    assert.strictEqual(pc.setLocalCalls, 1);

    // 3. First answer transitions to stable; 2nd/3rd relay dup answers are dropped
    const ans = { type: 'answer', sdp: 'v=0\r\nans-1\r\n' };
    assert.strictEqual(await simHandleAnswer(peerId, ans), true);
    assert.strictEqual(await simHandleAnswer(peerId, ans), false);
    assert.strictEqual(await simHandleAnswer(peerId, { type: 'answer', sdp: 'v=0\r\nstale\r\n' }), false);
    assert.strictEqual(pc.setRemoteCalls, 1);

    // 4. ICE restart after channel closed on already-negotiated PC does NOT add duplicate SCTP m-line
    state.dataChannels.get(peerId).readyState = 'closed';
    assert.strictEqual(await simCreateOffer(peerId), true);
    assert.strictEqual(pc.dataChannelCreates, 1);

    // 5. Transient setRemoteDescription error clears cached offer SDP so retry succeeds
    pc.signalingState = 'stable';
    const remoteOffer = { type: 'offer', sdp: 'v=0\r\noffer-retry\r\n' };
    pc.failNextSetRemote = true;
    assert.strictEqual(await simHandleOffer(peerId, remoteOffer), false);
    assert.strictEqual(await simHandleOffer(peerId, remoteOffer), true);
    // Duplicate from 2nd/3rd relay is dropped
    assert.strictEqual(await simHandleOffer(peerId, remoteOffer), false);
  });

  console.log(`\nResultado: ${passed}/${total} pruebas aprobadas.`);
  process.exit(passed === total ? 0 : 1);
})();
