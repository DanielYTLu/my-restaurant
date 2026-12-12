/* ==================================================
   本機儲存（依使用者分開命名空間）
   - 餐廳資料、同步佇列：IndexedDB
   - 群組、收藏、顯示設定、主題：localStorage（資料量小）
================================================== */

import { supabaseClient } from './supabase.js';
import { STORAGE_KEYS, DISPLAY_SETTINGS_DEFAULTS, FONT_SIZE_OPTIONS, VIRTUAL_UNCATEGORIZED_ID } from './config.js';
import { handleStorageError, debounce } from './utils.js';
import { idbGet, idbSet } from './db.js';

let currentUser = null;

export function setCurrentUser(user) {
    currentUser = user;
}

export function getCurrentUser() {
    return currentUser;
}

export function getStorageNamespace() {
    return currentUser?.id || "guest";
}

const keyFor = base => `${base}_${getStorageNamespace()}`;

// ---------- 餐廳（IndexedDB） ----------

export async function saveRestaurantsLocal(restaurants) {
    try {
        await idbSet(keyFor(STORAGE_KEYS.RESTAURANTS), restaurants);
    } catch (error) {
        handleStorageError(error, "儲存餐廳資料");
    }
}

export async function loadRestaurantsFromLocal() {
    const key = keyFor(STORAGE_KEYS.RESTAURANTS);

    try {
        const saved = await idbGet(key);
        if (Array.isArray(saved)) return saved;
    } catch (error) {
        console.warn("⚠️ 讀取 IndexedDB 餐廳資料失敗：", error);
    }

    // 舊版把餐廳存在 localStorage：搬到 IndexedDB 後刪除，釋放空間
    try {
        let raw = localStorage.getItem(key);
        let legacyKey = key;
        if (raw === null && getStorageNamespace() === "guest") {
            raw = localStorage.getItem(STORAGE_KEYS.RESTAURANTS);
            legacyKey = STORAGE_KEYS.RESTAURANTS;
        }

        const parsed = JSON.parse(raw || "[]");
        const restaurants = Array.isArray(parsed) ? parsed : [];
        if (raw !== null) {
            await saveRestaurantsLocal(restaurants);
            localStorage.removeItem(legacyKey);
        }
        return restaurants;
    } catch {
        return [];
    }
}

// ---------- 同步佇列（IndexedDB） ----------

export async function loadSyncQueue() {
    try {
        const queue = await idbGet(keyFor(STORAGE_KEYS.SYNC_QUEUE));
        return Array.isArray(queue) ? queue : [];
    } catch {
        return [];
    }
}

export async function saveSyncQueue(queue) {
    try {
        await idbSet(keyFor(STORAGE_KEYS.SYNC_QUEUE), queue);
    } catch (error) {
        handleStorageError(error, "儲存待同步資料");
    }
}

// ---------- 收藏（每位使用者各自一份） ----------

export function loadFavoritesLocal() {
    try {
        const saved = JSON.parse(localStorage.getItem(keyFor(STORAGE_KEYS.FAVORITES)) || "[]");
        return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch {
        return new Set();
    }
}

export function saveFavoritesLocal(favoriteIds) {
    try {
        localStorage.setItem(keyFor(STORAGE_KEYS.FAVORITES), JSON.stringify([...favoriteIds]));
    } catch (error) {
        handleStorageError(error, "儲存收藏");
    }
}

// ---------- 群組 ----------

export function saveGroupsLocal(groups, currentGroupId) {
    try {
        localStorage.setItem(keyFor(STORAGE_KEYS.RESTAURANT_GROUPS), JSON.stringify(groups));
        localStorage.setItem(keyFor(STORAGE_KEYS.CURRENT_GROUP), currentGroupId || "");
    } catch (error) {
        handleStorageError(error, "儲存群組資料");
    }
}

export function loadGroupsFromLocal() {
    try {
        const saved = JSON.parse(localStorage.getItem(keyFor(STORAGE_KEYS.RESTAURANT_GROUPS)) || "[]");
        const groups = Array.isArray(saved)
            ? saved
                .filter(group => group && group.id && group.name)
                .map(group => ({
                    id: String(group.id),
                    name: String(group.name),
                    visibility: group.visibility || "private",
                    invite_code: group.invite_code || null,
                    user_id: group.user_id || null,
                    created_at: group.created_at || null,
                    is_uncategorized: group.is_uncategorized === true || group.id === VIRTUAL_UNCATEGORIZED_ID
                }))
            : [];

        const currentGroupId = localStorage.getItem(keyFor(STORAGE_KEYS.CURRENT_GROUP)) || null;
        return { groups, currentGroupId };
    } catch {
        return { groups: [], currentGroupId: null };
    }
}

// ---------- 顯示設定 ----------

function normalizeDisplaySettings(saved) {
    const customOrder = {};
    if (saved?.customOrder && typeof saved.customOrder === "object" && !Array.isArray(saved.customOrder)) {
        Object.entries(saved.customOrder).forEach(([groupId, ids]) => {
            if (Array.isArray(ids)) customOrder[groupId] = ids.map(String);
        });
    }

    return {
        fontSize: FONT_SIZE_OPTIONS.includes(saved?.fontSize) ? saved.fontSize : DISPLAY_SETTINGS_DEFAULTS.fontSize,
        viewMode: saved?.viewMode === "list" ? "list" : "card",
        customOrder,
        visibleCategories: Array.isArray(saved?.visibleCategories)
            ? saved.visibleCategories.map(String)
            : [...DISPLAY_SETTINGS_DEFAULTS.visibleCategories]
    };
}

export async function loadDisplaySettings({ fromCloud = true } = {}) {
    let saved = null;

    if (currentUser && fromCloud) {
        try {
            const { data, error } = await supabaseClient
                .from("user_profiles")
                .select("display_settings")
                .eq("id", currentUser.id)
                .maybeSingle();

            if (!error && data?.display_settings && Object.keys(data.display_settings).length > 0) {
                saved = data.display_settings;
                localStorage.setItem(keyFor(STORAGE_KEYS.DISPLAY_SETTINGS), JSON.stringify(saved));
            }
        } catch (error) {
            console.warn("⚠️ 無法從雲端讀取顯示設定：", error);
        }
    }

    if (!saved) {
        try {
            saved = JSON.parse(localStorage.getItem(keyFor(STORAGE_KEYS.DISPLAY_SETTINGS)) || "null");
        } catch {
            saved = null;
        }
    }

    return normalizeDisplaySettings(saved);
}

// 雲端同步：短時間內多次調整只送一次；資料列不存在時改為新增
const syncDisplaySettingsToCloud = debounce(async (userId, settings) => {
    try {
        const { data, error } = await supabaseClient
            .from("user_profiles")
            .update({ display_settings: settings })
            .eq("id", userId)
            .select("id");

        if (error) throw error;

        if (!data || data.length === 0) {
            const { error: insertError } = await supabaseClient
                .from("user_profiles")
                .insert({ id: userId, email: currentUser?.email || null, display_settings: settings });
            if (insertError) throw insertError;
        }
    } catch (error) {
        console.warn("⚠️ 顯示設定未能同步到雲端（已存在本機）：", error);
    }
}, 600);

export function saveDisplaySettings(settings) {
    try {
        localStorage.setItem(keyFor(STORAGE_KEYS.DISPLAY_SETTINGS), JSON.stringify(settings));
    } catch (error) {
        handleStorageError(error, "儲存顯示設定");
    }

    if (currentUser) {
        syncDisplaySettingsToCloud(currentUser.id, settings);
    }
}

// ---------- 主題（不分使用者） ----------

export function loadTheme() {
    return localStorage.getItem(STORAGE_KEYS.THEME) || "system";
}

export function saveTheme(theme) {
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
}

// ---------- 公告 ----------

export function loadAnnouncementsData() {
    try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.ANNOUNCEMENTS_CACHE));
        const lastViewed = localStorage.getItem(STORAGE_KEYS.LAST_VIEWED_ANNOUNCEMENTS) || new Date(0).toISOString();
        return { cached, lastViewed };
    } catch {
        return { cached: null, lastViewed: new Date(0).toISOString() };
    }
}

export function saveAnnouncementsData(announcements, lastViewed) {
    try {
        if (announcements) {
            localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS_CACHE, JSON.stringify(announcements));
        }
        if (lastViewed) {
            localStorage.setItem(STORAGE_KEYS.LAST_VIEWED_ANNOUNCEMENTS, lastViewed);
        }
    } catch (error) {
        handleStorageError(error, "儲存公告資料");
    }
}
