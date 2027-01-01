const assert = require("assert");
const WebSocket = require("ws");
const { server } = require("./server");

function waitForMessage(ws, predicate, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off("message", onMsg);
            reject(new Error("Timed out waiting for signaling message"));
        }, timeoutMs);
        const onMsg = (raw) => {
            const msg = JSON.parse(String(raw));
            if (predicate(msg)) {
                clearTimeout(timer);
                ws.off("message", onMsg);
                resolve(msg);
            }
        };
        ws.on("message", onMsg);
    });
}

function openClient(port) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
    });
}

async function run() {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    let wsA;
    let wsB;
    try {
        wsA = await openClient(port);
        wsB = await openClient(port);

        // 1. Primitive / null / array JSON payloads must not crash the server
        wsA.send("null");
        wsA.send("123");
        wsA.send("[1,2]");

        // 2. Non-string peerId must return an error message
        const errPromise = waitForMessage(wsA, (m) => m.type === "error");
        wsA.send(JSON.stringify({ type: "register", peerId: { bad: 1 } }));
        const errMsg = await errPromise;
        assert.strictEqual(errMsg.type, "error");

        // 3. Valid registration + mesh-relay delivery
        const regA = waitForMessage(wsA, (m) => m.type === "registered" && m.peerId === "peerA");
        const regB = waitForMessage(wsB, (m) => m.type === "registered" && m.peerId === "peerB");
        wsA.send(JSON.stringify({ type: "register", peerId: "peerA", roomId: "room-test" }));
        wsB.send(JSON.stringify({ type: "register", peerId: "peerB", roomId: "room-test" }));
        await Promise.all([regA, regB]);

        const relayRecv = waitForMessage(wsB, (m) => m.type === "mesh-relay");
        const relayAck = waitForMessage(wsA, (m) => m.type === "mesh-relay-ack");
        wsA.send(JSON.stringify({ type: "mesh-relay", recipient: "peerB", payload: "ok-cipher" }));
        const [recv, ack] = await Promise.all([relayRecv, relayAck]);
        assert.strictEqual(recv.fromPeer, "peerA");
        assert.strictEqual(recv.payload, "ok-cipher");
        assert.strictEqual(ack.status, "delivered");

        console.log("SIGNALING_TESTS_PASSED");
    } finally {
        if (wsA) wsA.close();
        if (wsB) wsB.close();
        await new Promise((resolve) => server.close(resolve));
    }
}

run().catch((err) => {
    console.error("SIGNALING_TESTS_FAILED:", err);
    process.exit(1);
});
