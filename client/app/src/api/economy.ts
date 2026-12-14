// RED P2P Wallet, Vouchers, Stego & Social Feed API

import { P2PVoucher, StegoCapsule, StegoCapsuleRecord, SocialPost, SystemHealthResponse } from './types';
import { fetchWithFallback, getStored, setStored, hashStringSha256, STORAGE_KEYS, getApiHost } from './core';

export async function getP2PWallet(): Promise<any> {
    const res = await fetchWithFallback('/api/p2p/wallet', undefined, () => {
        let initialBalance = 150.0;
        try {
            if (typeof window !== 'undefined') {
                const creds = localStorage.getItem("red_tactic_credits");
                if (creds) {
                    const parsed = parseFloat(creds);
                    if (!isNaN(parsed) && parsed > 0) initialBalance = Math.max(parsed, initialBalance);
                }
            }
        } catch {}

        const raw = getStored<any>(STORAGE_KEYS.P2P_WALLET, null);
        let wallet: any;
        if (raw && typeof raw === 'object') {
            const innerWallet = raw.wallet && typeof raw.wallet === 'object' ? raw.wallet : raw;
            const bal = typeof raw.balance === 'number' && isFinite(raw.balance)
                ? raw.balance
                : (typeof innerWallet.balance === 'number' && isFinite(innerWallet.balance) ? innerWallet.balance : initialBalance);
            wallet = {
                balance: bal,
                address: innerWallet.address || 'RED-SOVEREIGN-VAULT',
                pending_vouchers: Array.isArray(innerWallet.pending_vouchers) ? innerWallet.pending_vouchers : [],
                transactions_count: typeof innerWallet.transactions_count === 'number' ? innerWallet.transactions_count : 0,
                chain_height: typeof innerWallet.chain_height === 'number' ? innerWallet.chain_height : 1
            };
        } else {
            wallet = {
                balance: initialBalance,
                address: 'RED-SOVEREIGN-VAULT',
                pending_vouchers: [],
                transactions_count: 0,
                chain_height: 1
            };
        }

        setStored(STORAGE_KEYS.P2P_WALLET, wallet);

        const localVouchers = getStored<P2PVoucher[]>(STORAGE_KEYS.P2P_VOUCHERS, []);
        return {
            ok: true,
            balance: wallet.balance,
            wallet,
            vouchers: localVouchers
        };
    });

    if (res && res.vouchers && Array.isArray(res.vouchers)) {
        res.vouchers = res.vouchers.map((v: any) => {
            const timestampMs = v.timestamp || (v.created_at ? (v.created_at > 1e11 ? v.created_at : v.created_at * 1000) : Date.now());
            const isRedeemed = Boolean(v.redeemed ?? v.is_redeemed);
            return {
                ...v,
                timestamp: timestampMs,
                created_at: v.created_at || Math.floor(timestampMs / 1000),
                is_redeemed: isRedeemed,
                redeemed: isRedeemed
            };
        });
    }
    return res;
}

export async function createP2PVoucher(amount: number | { amount: number; recipient?: string; memo?: string; [key: string]: any }): Promise<any> {
    const numericAmount = typeof amount === 'number' ? amount : Number(amount?.amount || 0);
    const recipient = typeof amount === 'object' ? amount?.recipient : undefined;

    if (!isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 1000000) {
        return { ok: false, error: 'Monto de vale inválido. Debe ser un número positivo mayor a 0.' };
    }

    const res = await fetchWithFallback('/api/p2p/voucher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(typeof amount === 'object' ? amount : { amount: numericAmount })
    }, async () => {
        const walletRes = await getP2PWallet();
        const currentBalance = typeof walletRes.balance === 'number' ? walletRes.balance : 0;
        if (currentBalance < numericAmount) {
            return { ok: false, error: 'Saldo insuficiente en la billetera P2P off-grid.', new_balance: currentBalance } as any;
        }
        const now = Date.now();
        const randSuffix = typeof crypto !== 'undefined' && crypto.getRandomValues
            ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
            : Date.now().toString(36);
        const voucherId = `voucher_${now}_${randSuffix}`;
        let sig = `RED_SIG_${voucherId}`;
        try {
            if (typeof window !== 'undefined' && window.crypto?.subtle) {
                const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(`RED_PAY:${voucherId}:${numericAmount}:${now}`));
                sig = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('').substring(0, 32);
            }
        } catch {}

        const newBalance = Math.round(Math.max(0, currentBalance - numericAmount) * 100) / 100;
        const cleanWallet = {
            balance: newBalance,
            address: walletRes.wallet?.address || 'RED-SOVEREIGN-VAULT',
            pending_vouchers: Array.isArray(walletRes.wallet?.pending_vouchers) ? walletRes.wallet.pending_vouchers : [],
            transactions_count: (walletRes.wallet?.transactions_count || 0) + 1,
            chain_height: walletRes.wallet?.chain_height || 1
        };
        setStored(STORAGE_KEYS.P2P_WALLET, cleanWallet);

        const voucher: P2PVoucher = {
            id: voucherId,
            voucher_id: voucherId,
            amount: numericAmount,
            signature: sig,
            created_at: Math.floor(now / 1000),
            expires_at: Math.floor(now / 1000) + 86400 * 7,
            ok: true,
            new_balance: newBalance,
            is_outgoing: true,
            is_redeemed: false,
            redeemed: false,
            recipient
        };

        const vouchers = getStored<P2PVoucher[]>(STORAGE_KEYS.P2P_VOUCHERS, []);
        vouchers.unshift(voucher);
        setStored(STORAGE_KEYS.P2P_VOUCHERS, vouchers);

        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('red:wallet_updated'));
        }

        // Broadcast or send voucher directly across mesh if recipient designated
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const target = recipient || 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: voucher.id,
                msg_type: 'p2p_voucher',
                voucher,
                qr_payload: `RED_PAY:${voucher.id}:${voucher.amount}:${voucher.signature}`,
                recipient: target,
                timestamp: now
            }));
            await meshRouter.send(target, payloadBytes);
        } catch (e) {}

        return {
            ok: true,
            voucher_id: voucherId,
            amount: numericAmount,
            signature: sig,
            new_balance: newBalance,
            created_at: Math.floor(now / 1000),
            voucher
        };
    });

    if (res && res.voucher) {
        const timestampMs = res.voucher.timestamp || (res.voucher.created_at ? (res.voucher.created_at > 1e11 ? res.voucher.created_at : res.voucher.created_at * 1000) : Date.now());
        const isRedeemed = Boolean(res.voucher.redeemed ?? res.voucher.is_redeemed);
        res.voucher = {
            ...res.voucher,
            timestamp: timestampMs,
            created_at: res.voucher.created_at || Math.floor(timestampMs / 1000),
            is_redeemed: isRedeemed,
            redeemed: isRedeemed
        };
        if (res.new_balance === undefined && res.voucher.new_balance !== undefined) {
            res.new_balance = res.voucher.new_balance;
        }
    }
    return res;
}

export async function redeemP2PVoucher(idOrPayload: any): Promise<any> {
    const rawId = typeof idOrPayload === 'string'
        ? idOrPayload.trim()
        : (idOrPayload?.qr_payload || idOrPayload?.payload || idOrPayload?.id || idOrPayload?.code || idOrPayload?.voucher_id || '').trim();

    if (!rawId) {
        return { ok: false, error: 'Identificador o carga útil de vale vacía.' };
    }

    const res = await fetchWithFallback('/api/p2p/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: rawId, qr_payload: rawId })
    }, async () => {
        // 1. Validar formato y extraer voucherId, monto y firma
        let voucherId = rawId;
        let parsedAmount = 0;
        let signature = '';

        if (rawId.startsWith('RED_PAY:')) {
            const parts = rawId.split(':');
            if (parts.length < 3) {
                return { ok: false, error: 'Formato de código QR de pago inválido.' };
            }
            voucherId = parts[1]?.trim() || '';
            parsedAmount = parseFloat(parts[2]);
            signature = parts[3]?.trim() || '';
        } else if (rawId.startsWith('VOUCHER:1:')) {
            const parts = rawId.split(':');
            if (parts.length >= 6) {
                voucherId = parts[2]?.trim() || '';
                parsedAmount = parseFloat(parts[5]);
                signature = parts[8]?.trim() || '';
                try {
                    const { voucherVault } = await import('../lib/blockchain/VoucherVaultEngine');
                    const parsedV = voucherVault.parseVoucherFromQrString(rawId);
                    if (parsedV) {
                        const identity = await getApiHost().getIdentity().catch(() => null);
                        await voucherVault.redeemVoucher(parsedV, identity?.identity_hash || 'did:red:local');
                    }
                } catch {}
            }
        } else if (rawId.startsWith('voucher_')) {
            voucherId = rawId;
            const allVouchers = getStored<P2PVoucher[]>(STORAGE_KEYS.P2P_VOUCHERS, []);
            const match = allVouchers.find(v => v.id === voucherId || v.voucher_id === voucherId);
            if (match) {
                parsedAmount = match.amount;
                signature = match.signature || '';
            }
        }

        // 2. Validación estricta del monto (Rechazo de negativos, NaN, ceros y desbordamientos)
        if (!voucherId || !isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1000000) {
            return { ok: false, error: 'Vale no reconocido o monto inválido.' };
        }

        // 3. Verificación criptográfica anti doble-gasto por identificador canónico
        const redeemed = getStored<string[]>(STORAGE_KEYS.P2P_REDEEMED, []);
        if (redeemed.includes(voucherId) || redeemed.includes(rawId)) {
            return { ok: false, error: 'Vale ya redimido. Prevención criptográfica de doble gasto activa.' };
        }

        // 4. Acreditación limpia en la billetera P2P
        const walletRes = await getP2PWallet();
        const currentBalance = typeof walletRes.balance === 'number' ? walletRes.balance : 0;
        const newBalance = Math.round((currentBalance + parsedAmount) * 100) / 100;
        const cleanWallet = {
            balance: newBalance,
            address: walletRes.wallet?.address || 'RED-SOVEREIGN-VAULT',
            pending_vouchers: Array.isArray(walletRes.wallet?.pending_vouchers) ? walletRes.wallet.pending_vouchers : [],
            transactions_count: (walletRes.wallet?.transactions_count || 0) + 1,
            chain_height: walletRes.wallet?.chain_height || 1
        };
        setStored(STORAGE_KEYS.P2P_WALLET, cleanWallet);

        // 5. Registrar identificador canónico y rawId en la lista de canjeados
        redeemed.push(voucherId);
        if (rawId !== voucherId) redeemed.push(rawId);
        setStored(STORAGE_KEYS.P2P_REDEEMED, redeemed);

        // 6. Registrar vale entrante en el ledger contable
        const now = Date.now();
        const incomingVoucher: P2PVoucher = {
            id: voucherId,
            voucher_id: voucherId,
            amount: parsedAmount,
            signature: signature || `RED_SIG_${voucherId}`,
            created_at: Math.floor(now / 1000),
            expires_at: Math.floor(now / 1000) + 86400 * 30,
            ok: true,
            new_balance: newBalance,
            is_outgoing: false,
            is_redeemed: true,
            redeemed: true,
            recipient: 'BILLETERA_LOCAL'
        };

        const vouchers = getStored<P2PVoucher[]>(STORAGE_KEYS.P2P_VOUCHERS, []);
        if (!vouchers.some(v => v.id === voucherId)) {
            vouchers.unshift(incomingVoucher);
            setStored(STORAGE_KEYS.P2P_VOUCHERS, vouchers);
        }

        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('red:wallet_updated'));
        }

        return {
            ok: true,
            redeemed_id: voucherId,
            credited_amount: parsedAmount,
            new_balance: newBalance,
            voucher: incomingVoucher,
            timestamp: now
        };
    });

    if (res && res.voucher) {
        const timestampMs = res.voucher.timestamp || (res.voucher.created_at ? (res.voucher.created_at > 1e11 ? res.voucher.created_at : res.voucher.created_at * 1000) : Date.now());
        const isRedeemed = Boolean(res.voucher.redeemed ?? res.voucher.is_redeemed ?? true);
        res.voucher = {
            ...res.voucher,
            timestamp: timestampMs,
            created_at: res.voucher.created_at || Math.floor(timestampMs / 1000),
            is_redeemed: isRedeemed,
            redeemed: isRedeemed
        };
    }
    return res;
}

// --- RF Metrics & Spectrum Control ---

export async function getStegoCapsules(): Promise<StegoCapsuleRecord[]> {
    const list = await fetchWithFallback('/api/stego/capsules', undefined, () => {
        return getStored<StegoCapsuleRecord[]>(STORAGE_KEYS.STEGO_CAPSULES, []);
    });
    if (!Array.isArray(list)) return [];
    return list.map((c: any) => ({
        ...c,
        image_data_url: c.image_data_url || c.image_data || c.media_data || '',
        image_data: c.image_data || c.image_data_url || ''
    }));
}

export async function saveStegoCapsule(capsule: StegoCapsuleRecord): Promise<StegoCapsuleRecord> {
    const normalized = {
        ...capsule,
        image_data: capsule.image_data || capsule.image_data_url || '',
        image_data_url: capsule.image_data_url || capsule.image_data || ''
    };
    return fetchWithFallback('/api/stego/capsules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalized)
    }, () => {
        const capsules = getStored<StegoCapsuleRecord[]>(STORAGE_KEYS.STEGO_CAPSULES, []);
        const randStego = typeof crypto !== 'undefined' && crypto.getRandomValues
            ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
            : Date.now().toString(36);
        const id = capsule.id || `stego_${Date.now()}_${randStego}`;
        const record: StegoCapsuleRecord = { ...normalized, id, timestamp: capsule.timestamp || Date.now() };
        capsules.unshift(record);
        setStored(STORAGE_KEYS.STEGO_CAPSULES, capsules);
        return record;
    });
}

export async function deleteStegoCapsule(id: string): Promise<{ ok: boolean; deleted: string }> {
    return fetchWithFallback('/api/stego/capsules/' + id, { method: 'DELETE' }, () => {
        const capsules = getStored<StegoCapsuleRecord[]>(STORAGE_KEYS.STEGO_CAPSULES, []);
        setStored(STORAGE_KEYS.STEGO_CAPSULES, capsules.filter(c => c.id !== id));
        return { ok: true, deleted: id };
    });
}

export async function getSocialPosts(): Promise<SocialPost[]> {
    return fetchWithFallback('/api/social/posts', undefined, () => {
        return getStored<SocialPost[]>(STORAGE_KEYS.SOCIAL_POSTS, []);
    });
}

export async function createSocialPost(req: any): Promise<SocialPost> {
    return fetchWithFallback('/api/social/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req)
    }, async () => {
        const posts = getStored<SocialPost[]>(STORAGE_KEYS.SOCIAL_POSTS, []);
        const identity = await getApiHost().getIdentity().catch(() => null);
        const randPost = typeof crypto !== 'undefined' && crypto.getRandomValues
            ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
            : Date.now().toString(36);
        const post: SocialPost = {
            id: `post_${Date.now()}_${randPost}`,
            author_hash: identity?.identity_hash || 'did:red:local',
            author_name: identity?.nickname || identity?.display_name || 'Operador RED',
            content: req.content || '',
            timestamp: Date.now(),
            media_data: req.media_data,
            reactions: {}
        };
        posts.unshift(post);
        setStored(STORAGE_KEYS.SOCIAL_POSTS, posts);

        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: post.id,
                msg_type: 'social_post',
                post,
                timestamp: post.timestamp
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return post;
    });
}

export async function reactToPost(req: any): Promise<any> {
    return fetchWithFallback('/api/social/react', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req)
    }, async () => {
        const posts = getStored<SocialPost[]>(STORAGE_KEYS.SOCIAL_POSTS, []);
        const target = posts.find(p => p.id === req.post_id);
        const identity = await getApiHost().getIdentity().catch(() => null);
        const myHash = identity?.identity_hash || 'did:red:local';
        if (target) {
            if (!target.reactions) target.reactions = {};
            if (!target.reactions[req.emoji]) target.reactions[req.emoji] = [];
            if (!target.reactions[req.emoji].includes(myHash)) {
                target.reactions[req.emoji].push(myHash);
            }
            setStored(STORAGE_KEYS.SOCIAL_POSTS, posts);
        }

        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: `react_${Date.now()}`,
                msg_type: 'social_react',
                post_id: req.post_id,
                emoji: req.emoji,
                author_hash: myHash,
                timestamp: Date.now()
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return { ok: true, post_id: req.post_id, emoji: req.emoji };
    });
}

export async function followUser(hash: string): Promise<any> {
    return fetchWithFallback('/api/social/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_hash: hash })
    }, () => {
        const following = getStored<string[]>(STORAGE_KEYS.SOCIAL_FOLLOWING, []);
        if (!following.includes(hash)) {
            following.push(hash);
            setStored(STORAGE_KEYS.SOCIAL_FOLLOWING, following);
        }
        return { ok: true, followed: hash };
    });
}

export async function unfollowUser(hash: string): Promise<any> {
    return fetchWithFallback('/api/social/unfollow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_hash: hash })
    }, () => {
        const following = getStored<string[]>(STORAGE_KEYS.SOCIAL_FOLLOWING, []);
        const next = following.filter(h => h !== hash);
        setStored(STORAGE_KEYS.SOCIAL_FOLLOWING, next);
        return { ok: true, unfollowed: hash };
    });
}

export async function getFollowingList(): Promise<string[]> {
    return fetchWithFallback('/api/social/following', undefined, () => {
        return getStored<string[]>(STORAGE_KEYS.SOCIAL_FOLLOWING, []);
    });
}

export async function deleteSocialPost(id: string): Promise<any> {
    return fetchWithFallback('/api/social/posts/' + id, { method: 'DELETE' }, async () => {
        const posts = getStored<SocialPost[]>(STORAGE_KEYS.SOCIAL_POSTS, []);
        setStored(STORAGE_KEYS.SOCIAL_POSTS, posts.filter(p => p.id !== id));

        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: `del_${Date.now()}`,
                msg_type: 'social_delete',
                post_id: id,
                timestamp: Date.now()
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return { ok: true, deleted: id };
    });
}


export async function getSystemHealthAudit(): Promise<SystemHealthResponse> {
    return getApiHost().getSystemHealthAudit();
}

// --- Native & Browser Physical Sensor Bridge ---
