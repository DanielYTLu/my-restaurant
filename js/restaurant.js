/* ==================================================
   Restaurant 資料層
   - 雲端 CRUD、每人各自的收藏
   - 離線時寫入本機並放進同步佇列，恢復連線後自動上傳
================================================== */

import { WEEK_DAYS, VIRTUAL_UNCATEGORIZED_ID } from './config.js';
import { supabaseClient, isSupabaseConnected } from './supabase.js';
import {
    getCurrentUser,
    saveRestaurantsLocal,
    loadRestaurantsFromLocal,
    loadFavoritesLocal,
    saveFavoritesLocal,
    loadSyncQueue,
    saveSyncQueue
} from './storage.js';
import { showToast, isNetworkError, log } from './utils.js';
import { uploadDataUrlIfPossible, isDataUrl } from './image.js';

let restaurants = [];
let favoriteIds = new Set();

const LOCAL_ID_PREFIX = "local-";

export function isLocalId(id) {
    return String(id).startsWith(LOCAL_ID_PREFIX);
}

// ---------- 營業時間 ----------

export function createEmptyWeeklyHours() {
    return Object.fromEntries(WEEK_DAYS.map(day => [day.key, { open: false, start: "", end: "" }]));
}

export function normalizeWeeklyHours(value) {
    let parsed = value;

    if (typeof parsed === "string") {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            parsed = null;
        }
    }

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const weeklyHours = createEmptyWeeklyHours();
        WEEK_DAYS.forEach(day => {
            const entry = parsed[day.key];
            if (entry && typeof entry === "object") {
                weeklyHours[day.key] = { open: entry.open === true, start: entry.start || "", end: entry.end || "" };
            }
        });
        return weeklyHours;
    }

    // 舊版字串格式，例如 "11:30 - 21:30"
    const legacyMatch = String(value || "").match(/(\d{1,2}:\d{2})\s*[-~～–]\s*(\d{1,2}:\d{2})/);
    if (legacyMatch) {
        return Object.fromEntries(
            WEEK_DAYS.map(day => [day.key, { open: true, start: legacyMatch[1], end: legacyMatch[2] }])
        );
    }

    return createEmptyWeeklyHours();
}

export function formatHoursRange(hours) {
    if (!(hours.open && hours.start && hours.end)) return "公休";
    const overnight = hours.end <= hours.start;
    return `${hours.start}–${overnight ? "隔日 " : ""}${hours.end}`;
}

export function getTodayHours(restaurant) {
    const dayKey = WEEK_DAYS[(new Date().getDay() + 6) % 7].key;
    return normalizeWeeklyHours(restaurant.hours)[dayKey];
}

export function getHoursSummary(restaurant) {
    const todayHours = getTodayHours(restaurant);
    return todayHours.open && todayHours.start && todayHours.end
        ? `🟢 今日營業 ${formatHoursRange(todayHours)}`
        : "🔴 今日公休";
}

export function getWeeklyHoursText(restaurant) {
    const weeklyHours = normalizeWeeklyHours(restaurant.hours);
    return WEEK_DAYS.map(day => `星期${day.label}　${formatHoursRange(weeklyHours[day.key])}`).join("\n");
}

// ---------- 資料轉換 ----------

export function mapSupabaseToRestaurant(row) {
    const id = String(row.id);
    return {
        id,
        name: row.name || "",
        category: row.category || "",
        rating: row.rating !== null && row.rating !== undefined ? Number(row.rating) : null,
        image: row.restaurant_image_url || "",
        phone: row.phone || "",
        address: row.address || "",
        hours: normalizeWeeklyHours(row.opening_hours),
        maps: row.google_maps_url || "",
        menuImages: Array.isArray(row.menu_images) ? row.menu_images.filter(Boolean) : [],
        description: row.notes || "",
        favorite: favoriteIds.has(id),
        groupId: row.group_id ? String(row.group_id) : null,
        userId: row.user_id || null
    };
}

// 注意：更新時不送 user_id，避免共享群組成員編輯後把餐廳擁有者改成自己
export function mapRestaurantToSupabase(restaurant, { forInsert = false } = {}) {
    const payload = {
        name: restaurant.name || null,
        category: restaurant.category || null,
        rating: restaurant.rating !== null && restaurant.rating !== undefined && restaurant.rating !== ""
            ? Number(restaurant.rating)
            : null,
        phone: restaurant.phone || null,
        opening_hours: JSON.stringify(normalizeWeeklyHours(restaurant.hours)),
        google_maps_url: restaurant.maps || null,
        restaurant_image_url: restaurant.image || null,
        notes: restaurant.description || null,
        address: restaurant.address || null,
        menu_images: Array.isArray(restaurant.menuImages) ? restaurant.menuImages : [],
        // 前端虛擬「未分類」不存在於資料庫，送出時轉為 null
        group_id: restaurant.groupId && restaurant.groupId !== VIRTUAL_UNCATEGORIZED_ID ? restaurant.groupId : null
    };

    if (forInsert) {
        payload.user_id = getCurrentUser()?.id || null;
    }

    return payload;
}

// ---------- 狀態 ----------

export function getRestaurants() {
    return restaurants;
}

export function setRestaurants(data) {
    restaurants = data;
}

export function findRestaurant(id) {
    return restaurants.find(r => String(r.id) === String(id)) || null;
}

function applyFavorites() {
    restaurants.forEach(r => {
        r.favorite = favoriteIds.has(String(r.id));
    });
}

function persistLocal() {
    saveRestaurantsLocal(restaurants);
    saveFavoritesLocal(favoriteIds);
}

function canUseCloud() {
    return Boolean(getCurrentUser()) && isSupabaseConnected();
}

// ---------- 載入 ----------

// 從本機快取載入（離線或雲端失敗時使用）
export async function loadRestaurantsLocal() {
    restaurants = await loadRestaurantsFromLocal();
    favoriteIds = loadFavoritesLocal();
    // 舊資料把收藏存在餐廳上：轉成個人收藏
    restaurants.forEach(r => {
        if (r.favorite === true) favoriteIds.add(String(r.id));
    });
    applyFavorites();
}

// 從雲端載入；回傳是否成功
export async function loadRestaurantsFromSupabase() {
    try {
        const user = getCurrentUser();
        const [restaurantResult, favoriteResult] = await Promise.all([
            supabaseClient.from("restaurants").select("*").order("created_at", { ascending: false }),
            user
                ? supabaseClient.from("user_favorites").select("restaurant_id")
                : Promise.resolve({ data: null, error: null })
        ]);

        if (restaurantResult.error) {
            console.error("❌ Supabase 讀取餐廳失敗：", restaurantResult.error);
            return false;
        }

        if (user && !favoriteResult.error && Array.isArray(favoriteResult.data)) {
            favoriteIds = new Set(favoriteResult.data.map(row => String(row.restaurant_id)));
        } else if (!user) {
            favoriteIds = loadFavoritesLocal();
        }

        // 保留尚未同步上去的離線新增餐廳
        const pendingLocal = (await loadRestaurantsFromLocal()).filter(r => isLocalId(r.id));
        if (user) {
            loadFavoritesLocal().forEach(id => {
                if (isLocalId(id)) favoriteIds.add(id);
            });
        }

        restaurants = [...pendingLocal, ...restaurantResult.data.map(mapSupabaseToRestaurant)];
        applyFavorites();
        persistLocal();
        return true;
    } catch (error) {
        console.error("❌ Supabase 連線失敗：", error);
        return false;
    }
}

// ---------- 雲端 CRUD（低階） ----------

async function insertRemote(restaurant) {
    const { data, error } = await supabaseClient
        .from("restaurants")
        .insert(mapRestaurantToSupabase(restaurant, { forInsert: true }))
        .select()
        .single();
    if (error) throw error;
    return mapSupabaseToRestaurant(data);
}

async function updateRemote(id, restaurant) {
    const { data, error } = await supabaseClient
        .from("restaurants")
        .update(mapRestaurantToSupabase(restaurant))
        .eq("id", id)
        .select()
        .single();
    if (error) throw error;
    return mapSupabaseToRestaurant(data);
}

async function deleteRemote(id) {
    const { error } = await supabaseClient.from("restaurants").delete().eq("id", id);
    if (error) throw error;
}

async function setFavoriteRemote(id, favorite) {
    const userId = getCurrentUser()?.id;
    if (!userId) return;
    const query = favorite
        ? supabaseClient.from("user_favorites").upsert({ user_id: userId, restaurant_id: Number(id) })
        : supabaseClient.from("user_favorites").delete().eq("user_id", userId).eq("restaurant_id", Number(id));
    const { error } = await query;
    if (error) throw error;
}

async function uploadPendingImages(restaurant) {
    const canUpload = canUseCloud();
    return {
        ...restaurant,
        image: await uploadDataUrlIfPossible(restaurant.image, { canUpload }),
        menuImages: await Promise.all((restaurant.menuImages || []).map(img => uploadDataUrlIfPossible(img, { canUpload })))
    };
}

// ---------- 同步佇列 ----------

// 合併同一間餐廳的多筆操作，避免重複上傳
async function enqueue(op) {
    if (!getCurrentUser()) return; // 訪客資料只存本機，不需同步

    let queue = await loadSyncQueue();
    const sameTarget = item => String(item.restaurantId) === String(op.restaurantId);

    if (op.type === "update") {
        const existing = queue.find(item => sameTarget(item) && (item.type === "create" || item.type === "update"));
        if (existing) {
            existing.data = { ...existing.data, ...op.data };
            await saveSyncQueue(queue);
            return;
        }
    }

    if (op.type === "delete") {
        const hadCreate = queue.some(item => sameTarget(item) && item.type === "create");
        queue = queue.filter(item => !sameTarget(item));
        if (hadCreate) {
            await saveSyncQueue(queue);
            return;
        }
    }

    if (op.type === "favorite") {
        queue = queue.filter(item => !(sameTarget(item) && item.type === "favorite"));
    }

    queue.push({ ...op, queuedAt: Date.now() });
    await saveSyncQueue(queue);
}

export async function getPendingSyncCount() {
    return (await loadSyncQueue()).length;
}

let isFlushing = false;

// 把離線期間的變更依序送到雲端；回傳成功同步的筆數
export async function flushSyncQueue({ onIdRemap } = {}) {
    if (isFlushing || !canUseCloud()) return 0;
    isFlushing = true;

    let queue = await loadSyncQueue();
    let synced = 0;
    const failed = [];

    try {
        while (queue.length > 0) {
            const op = queue[0];
            try {
                if (op.type === "create") {
                    const prepared = await uploadPendingImages(op.data);
                    const saved = await insertRemote(prepared);
                    const oldId = String(op.restaurantId);
                    // 本機暫時 ID → 雲端 ID
                    queue.slice(1).forEach(item => {
                        if (String(item.restaurantId) === oldId) item.restaurantId = saved.id;
                    });
                    if (favoriteIds.delete(oldId)) favoriteIds.add(saved.id);
                    const index = restaurants.findIndex(r => String(r.id) === oldId);
                    if (index !== -1) restaurants[index] = { ...saved, favorite: favoriteIds.has(saved.id) };
                    onIdRemap?.(oldId, saved.id);
                } else if (op.type === "update") {
                    const prepared = await uploadPendingImages(op.data);
                    const saved = await updateRemote(op.restaurantId, prepared);
                    const index = restaurants.findIndex(r => String(r.id) === String(op.restaurantId));
                    if (index !== -1) restaurants[index] = { ...saved, favorite: favoriteIds.has(saved.id) };
                } else if (op.type === "delete") {
                    await deleteRemote(op.restaurantId);
                } else if (op.type === "favorite") {
                    await setFavoriteRemote(op.restaurantId, op.favorite);
                }
                synced++;
            } catch (error) {
                if (isNetworkError(error)) {
                    break; // 又斷線了：保留剩下的，下次再試
                }
                console.error("❌ 同步失敗，已略過此筆：", op, error);
                failed.push(op);
            }
            queue = queue.slice(1);
            await saveSyncQueue(queue);
        }
    } finally {
        isFlushing = false;
        persistLocal();
    }

    if (failed.length > 0) {
        showToast(`⚠️ 有 ${failed.length} 筆離線變更無法同步（可能沒有權限），已略過`, "error");
    } else if (synced > 0) {
        showToast(`☁️ 已同步 ${synced} 筆離線變更`, "success");
    }

    log("同步完成", { synced, failed: failed.length, remaining: queue.length });
    return synced;
}

// ---------- 對外操作 ----------

// 新增或更新餐廳。回傳 { restaurant, synced }，synced=false 表示只存在本機
export async function saveRestaurant(data, editingId = null) {
    const isEdit = Boolean(editingId);

    if (canUseCloud() && !(isEdit && isLocalId(editingId))) {
        try {
            const prepared = await uploadPendingImages(data);
            const saved = isEdit ? await updateRemote(editingId, prepared) : await insertRemote(prepared);
            saved.favorite = favoriteIds.has(saved.id);

            if (isEdit) {
                const index = restaurants.findIndex(r => String(r.id) === String(editingId));
                if (index !== -1) restaurants[index] = saved;
            } else {
                restaurants.unshift(saved);
            }
            persistLocal();
            return { restaurant: saved, synced: true };
        } catch (error) {
            if (!isNetworkError(error)) {
                throw error; // 權限或資料錯誤：直接讓使用者知道
            }
            console.warn("⚠️ 雲端暫時無法連線，改為離線儲存：", error);
        }
    }

    // 離線：先存本機，登入中的使用者會排入同步佇列
    let restaurant;
    if (isEdit) {
        const index = restaurants.findIndex(r => String(r.id) === String(editingId));
        if (index === -1) throw new Error("找不到要編輯的餐廳");
        restaurant = { ...restaurants[index], ...data };
        restaurants[index] = restaurant;
        await enqueue({ type: "update", restaurantId: editingId, data: restaurant });
    } else {
        restaurant = { ...data, id: `${LOCAL_ID_PREFIX}${Date.now()}`, favorite: false };
        restaurants.unshift(restaurant);
        await enqueue({ type: "create", restaurantId: restaurant.id, data: restaurant });
    }

    persistLocal();
    return { restaurant, synced: false };
}

export async function deleteRestaurant(id) {
    if (canUseCloud() && !isLocalId(id)) {
        try {
            await deleteRemote(id);
        } catch (error) {
            if (!isNetworkError(error)) {
                const message = error.code === "42501" ? "沒有權限刪除這間餐廳" : `刪除失敗：${error.message}`;
                showToast(`🚫 ${message}`, "error");
                return { ok: false };
            }
            await enqueue({ type: "delete", restaurantId: id });
            removeLocally(id);
            return { ok: true, synced: false };
        }
        removeLocally(id);
        return { ok: true, synced: true };
    }

    await enqueue({ type: "delete", restaurantId: id });
    removeLocally(id);
    return { ok: true, synced: false };
}

function removeLocally(id) {
    restaurants = restaurants.filter(r => String(r.id) !== String(id));
    favoriteIds.delete(String(id));
    persistLocal();
}

// 切換收藏：先更新畫面，再同步雲端；失敗時還原
export async function toggleFavorite(id) {
    const restaurant = findRestaurant(id);
    if (!restaurant) return null;

    const key = String(id);
    const newFavorite = !favoriteIds.has(key);
    newFavorite ? favoriteIds.add(key) : favoriteIds.delete(key);
    restaurant.favorite = newFavorite;
    persistLocal();

    if (!getCurrentUser()) return newFavorite;

    if (canUseCloud() && !isLocalId(id)) {
        try {
            await setFavoriteRemote(id, newFavorite);
            return newFavorite;
        } catch (error) {
            if (!isNetworkError(error)) {
                newFavorite ? favoriteIds.delete(key) : favoriteIds.add(key);
                restaurant.favorite = !newFavorite;
                persistLocal();
                showToast("⚠️ 收藏同步失敗，已恢復原狀態", "error");
                return !newFavorite;
            }
        }
    }

    await enqueue({ type: "favorite", restaurantId: id, favorite: newFavorite });
    return newFavorite;
}

// 把某群組的餐廳在本機改到另一個群組（刪除群組後使用）
export function moveRestaurantsLocally(fromGroupId, toGroupId) {
    restaurants.forEach(r => {
        if (String(r.groupId) === String(fromGroupId)) r.groupId = toGroupId;
    });
    persistLocal();
}

export { isDataUrl };
