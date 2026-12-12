/* ==================================================
   Supabase Client 與連線狀態
================================================== */

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

export const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

let supabaseConnected = false;
// 離線模式：雲端無法連線且未登入時，允許只用本機資料
let offlineMode = false;

export function isSupabaseConnected() {
    return supabaseConnected;
}

export function setSupabaseConnected(status) {
    supabaseConnected = Boolean(status);
}

export function isOfflineMode() {
    return offlineMode;
}

export function setOfflineMode(status) {
    offlineMode = Boolean(status);
}

// 快速檢查 Supabase 是否可連線（避免雲端掛掉時啟動要等十幾秒）
export async function probeSupabase(timeoutMs = 3000) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return false;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        await fetch(`${SUPABASE_URL}/auth/v1/health`, {
            headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
            signal: controller.signal
        });
        return true; // 只要伺服器有回應（即使是 4xx）就代表可連線
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}
