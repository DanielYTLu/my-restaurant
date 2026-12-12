/* ==================================================
   群組資料層
   - 權限與「已加入的共享群組」以資料庫（group_members + RLS）為準
   - 每位使用者在資料庫有一個真正的「未分類」群組（註冊時自動建立）
================================================== */

import { UNCATEGORIZED_GROUP_NAME, VIRTUAL_UNCATEGORIZED_ID } from './config.js';
import { supabaseClient, isOfflineMode } from './supabase.js';
import { getCurrentUser, saveGroupsLocal, loadGroupsFromLocal } from './storage.js';
import { generateInviteCode, generateUuid, showToast, log } from './utils.js';

let restaurantGroups = [];
let currentGroupId = null;
let joinedGroupIds = new Set();

function normalizeGroup(row) {
    return {
        id: String(row.id),
        name: row.name || UNCATEGORIZED_GROUP_NAME,
        visibility: row.visibility || "private",
        invite_code: row.invite_code || null,
        user_id: row.user_id || null,
        created_at: row.created_at || null,
        is_uncategorized: row.is_uncategorized === true || String(row.id) === VIRTUAL_UNCATEGORIZED_ID
    };
}

function createVirtualUncategorized() {
    return normalizeGroup({ id: VIRTUAL_UNCATEGORIZED_ID, name: UNCATEGORIZED_GROUP_NAME, is_uncategorized: true });
}

export function isUncategorizedGroup(group) {
    return Boolean(group?.is_uncategorized);
}

function persist() {
    saveGroupsLocal(restaurantGroups, currentGroupId);
}

// ---------- 載入 ----------

export function loadGroupsLocal() {
    const { groups, currentGroupId: savedId } = loadGroupsFromLocal();
    restaurantGroups = groups;
    currentGroupId = savedId;
    joinedGroupIds = new Set();
    ensureGroupsInitialized();
}

export async function loadGroupsFromSupabase() {
    const user = getCurrentUser();

    try {
        const [groupResult, memberResult] = await Promise.all([
            supabaseClient.from("restaurant_groups").select("*").order("created_at", { ascending: true }),
            user
                ? supabaseClient.from("group_members").select("group_id").eq("user_id", user.id)
                : Promise.resolve({ data: [], error: null })
        ]);

        if (groupResult.error) {
            console.error("❌ 群組讀取失敗：", groupResult.error);
            return false;
        }

        joinedGroupIds = new Set((memberResult.data || []).map(row => String(row.group_id)));

        // 只保留自己的「未分類」；別人的未分類群組不顯示
        restaurantGroups = (groupResult.data || [])
            .map(normalizeGroup)
            .filter(group => !group.is_uncategorized || (user && group.user_id === user.id));

        log("群組載入完成", restaurantGroups.length);
        ensureGroupsInitialized();
        return true;
    } catch (error) {
        console.error("❌ 群組連線失敗：", error);
        return false;
    }
}

// 確保有且只有一個「未分類」，並且目前群組有效
export function ensureGroupsInitialized() {
    const uncategorized = restaurantGroups.filter(isUncategorizedGroup);
    if (uncategorized.length > 1) {
        const keep = uncategorized.find(g => g.id !== VIRTUAL_UNCATEGORIZED_ID) || uncategorized[0];
        restaurantGroups = restaurantGroups.filter(g => !isUncategorizedGroup(g) || g === keep);
    } else if (uncategorized.length === 0) {
        restaurantGroups.unshift(createVirtualUncategorized());
    }

    // 「未分類」固定排第一
    restaurantGroups.sort((a, b) => Number(isUncategorizedGroup(b)) - Number(isUncategorizedGroup(a)));

    if (!currentGroupId || !restaurantGroups.some(g => g.id === currentGroupId)) {
        currentGroupId = restaurantGroups[0].id;
    }
    persist();
}

// ---------- 查詢 ----------

export function getGroups() {
    return restaurantGroups;
}

export function getCurrentGroupId() {
    return currentGroupId;
}

export function getCurrentGroup() {
    return restaurantGroups.find(g => g.id === currentGroupId) || null;
}

export function getCurrentGroupName() {
    return getCurrentGroup()?.name || UNCATEGORIZED_GROUP_NAME;
}

export function getUncategorizedGroupId() {
    return restaurantGroups.find(isUncategorizedGroup)?.id || restaurantGroups[0]?.id || null;
}

// 給資料庫用：虛擬未分類對應到 null
export function toDatabaseGroupId(groupId) {
    return groupId && groupId !== VIRTUAL_UNCATEGORIZED_ID ? groupId : null;
}

export function isGroupOwner(group) {
    const user = getCurrentUser();
    if (!group) return false;
    if (!user) return !group.user_id; // 離線訪客：本機群組
    return group.user_id === user.id || (group.id === VIRTUAL_UNCATEGORIZED_ID);
}

export function isJoinedGroup(group) {
    return Boolean(group) && joinedGroupIds.has(String(group.id));
}

export function canEditGroup(group) {
    if (!group) return false;
    const user = getCurrentUser();

    if (!user) {
        // 未登入只有離線模式能編輯本機資料
        return isOfflineMode() && (!group.user_id || group.id === VIRTUAL_UNCATEGORIZED_ID);
    }

    return isGroupOwner(group) || (group.visibility === "shared" && isJoinedGroup(group));
}

export function canEditCurrentGroup() {
    return canEditGroup(getCurrentGroup());
}

export function getGroupFilteredRestaurants(source) {
    if (!currentGroupId) return source;

    const validGroupIds = new Set(restaurantGroups.map(g => String(g.id)));
    const uncategorizedId = getUncategorizedGroupId();

    return source.filter(restaurant => {
        let groupId = restaurant.groupId ? String(restaurant.groupId) : null;
        if (!groupId || !validGroupIds.has(groupId)) {
            // 沒有群組（或群組已不存在）的「自己的」餐廳歸到未分類；別人的不顯示在我的未分類
            const user = getCurrentUser();
            if (user && restaurant.userId && restaurant.userId !== user.id) return false;
            groupId = uncategorizedId;
        }
        return groupId === currentGroupId;
    });
}

// ---------- 切換 ----------

export function switchGroup(groupId) {
    if (!groupId || groupId === currentGroupId) return;
    const target = restaurantGroups.find(g => g.id === groupId);
    if (!target) return;

    currentGroupId = groupId;
    persist();
    window.dispatchEvent(new CustomEvent("groupSwitched", { detail: { groupId, groupName: target.name } }));
}

// ---------- 新增 / 修改 / 刪除 ----------

async function insertGroupWithUniqueCode(payload) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const { data, error } = await supabaseClient.from("restaurant_groups").insert(payload).select().single();
        if (!error) return data;
        // 邀請碼撞號（unique violation）就換一組再試
        if (error.code === "23505" && payload.invite_code) {
            payload.invite_code = generateInviteCode();
            continue;
        }
        throw error;
    }
    throw new Error("無法產生唯一的邀請碼，請再試一次");
}

export async function createGroup({ name, visibility, inviteCode }) {
    const user = getCurrentUser();
    if (!user) throw new Error("請先登入帳號後再建立群組");

    const data = await insertGroupWithUniqueCode({
        id: generateUuid(),
        name,
        visibility,
        invite_code: visibility === "shared" ? (inviteCode || generateInviteCode()) : null,
        user_id: user.id
    });

    const group = normalizeGroup(data);
    restaurantGroups.push(group);
    currentGroupId = group.id;
    persist();
    return group;
}

export async function updateGroup(groupId, { name, visibility }) {
    const group = restaurantGroups.find(g => g.id === groupId);
    if (!group) throw new Error("找不到群組");
    if (isUncategorizedGroup(group)) throw new Error("「未分類」群組不可修改");

    const inviteCode = visibility === "shared" ? (group.invite_code || generateInviteCode()) : null;

    const { data, error } = await supabaseClient
        .from("restaurant_groups")
        .update({ name, visibility, invite_code: inviteCode })
        .eq("id", groupId)
        .select()
        .single();

    if (error) throw error;

    Object.assign(group, normalizeGroup(data));
    persist();
    return group;
}

// 刪除群組：其中的餐廳一次搬到「未分類」，再刪群組
export async function deleteGroup(groupId) {
    const group = restaurantGroups.find(g => String(g.id) === String(groupId));
    if (!group) throw new Error("找不到要刪除的群組");
    if (isUncategorizedGroup(group)) throw new Error("「未分類」群組不能刪除");
    if (!isGroupOwner(group)) throw new Error("只有群組擁有者可以刪除群組");

    const uncategorizedId = getUncategorizedGroupId();

    const { error: moveError } = await supabaseClient
        .from("restaurants")
        .update({ group_id: toDatabaseGroupId(uncategorizedId) })
        .eq("group_id", groupId);
    if (moveError) throw new Error(`餐廳移到未分類失敗：${moveError.message}`);

    const { error: deleteError } = await supabaseClient.from("restaurant_groups").delete().eq("id", groupId);
    if (deleteError) throw new Error(`群組刪除失敗：${deleteError.message}`);

    restaurantGroups = restaurantGroups.filter(g => String(g.id) !== String(groupId));
    if (String(currentGroupId) === String(groupId)) currentGroupId = uncategorizedId;
    persist();
    return { uncategorizedId };
}

// 以邀請碼加入共享群組（由資料庫函式檢查並限制嘗試次數）
export async function joinGroupByInviteCode(inviteCode) {
    const code = String(inviteCode || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
        return { success: false, message: "請輸入有效的 6 位數邀請碼" };
    }
    if (!getCurrentUser()) {
        return { success: false, message: "請先登入帳號" };
    }

    const { data, error } = await supabaseClient.rpc("join_shared_group", { p_invite_code: code });
    if (error) {
        console.error("Join group error:", error);
        return { success: false, message: "加入群組時發生錯誤" };
    }
    if (!data?.success) {
        return { success: false, message: data?.message || "加入失敗" };
    }

    const group = normalizeGroup(data.group);
    if (!restaurantGroups.some(g => g.id === group.id)) restaurantGroups.push(group);
    joinedGroupIds.add(group.id);
    currentGroupId = group.id;
    persist();
    return { success: true, group };
}

export async function leaveGroup(groupId) {
    const user = getCurrentUser();
    if (!user) throw new Error("請先登入");

    const { error } = await supabaseClient
        .from("group_members")
        .delete()
        .eq("group_id", groupId)
        .eq("user_id", user.id);
    if (error) throw error;

    joinedGroupIds.delete(String(groupId));
    const group = restaurantGroups.find(g => g.id === groupId);
    // 共享群組退出後就看不到了；公開群組仍可瀏覽
    if (group && group.visibility !== "public") {
        restaurantGroups = restaurantGroups.filter(g => g.id !== groupId);
    }
    if (currentGroupId === groupId) currentGroupId = getUncategorizedGroupId();
    persist();
}

export function notifyGroupError(error) {
    console.error(error);
    showToast(`❌ ${error.message || error}`, "error");
}
