/* ==================================================
   群組介面：切換、建立、修改、刪除、加入 / 退出共享群組
================================================== */

import {
    getGroups,
    getCurrentGroupId,
    switchGroup,
    createGroup,
    updateGroup,
    deleteGroup,
    joinGroupByInviteCode,
    leaveGroup,
    isUncategorizedGroup,
    isGroupOwner,
    isJoinedGroup,
    notifyGroupError
} from './group.js';
import { getCurrentUser } from './storage.js';
import { isSupabaseConnected } from './supabase.js';
import { moveRestaurantsLocally, getRestaurants } from './restaurant.js';
import { escapeHtml, showToast, copyToClipboard, generateInviteCode } from './utils.js';
import { confirmDialog } from './dialog.js';
import { updateGroupSwitchButton, requestViewRefresh } from './ui.js';
import AppLoading from './loading.js';

const groupSheetModal = document.getElementById("groupSheetModal");
const groupFormModal = document.getElementById("groupFormModal");
const groupForm = document.getElementById("groupForm");
const groupNameInput = document.getElementById("groupNameInput");
const groupVisibilitySelect = document.getElementById("groupVisibilitySelect");
const groupFormTitle = document.getElementById("groupFormTitle");
const submitGroupFormButton = document.getElementById("submitGroupFormButton");
const groupInviteCodeField = document.getElementById("groupInviteCodeField");
const groupInviteCodeDisplay = document.getElementById("groupInviteCodeDisplay");
const joinGroupContainer = document.getElementById("joinGroupContainer");
const openJoinGroupButton = document.getElementById("openJoinGroupButton");
const joinInviteCodeInput = document.getElementById("joinInviteCodeInput");

const BADGES = {
    public: `<span class="group-badge group-badge-public">🌐 公開</span>`,
    shared: `<span class="group-badge group-badge-shared">🤝 共享</span>`,
    private: `<span class="group-badge group-badge-private">🔒 私人</span>`,
    readonly: `<span class="group-badge group-badge-readonly">👁️ 唯讀</span>`,
    joined: `<span class="group-badge group-badge-joined">✅ 已加入</span>`
};

function requireCloud() {
    if (!getCurrentUser()) {
        showToast("請先登入帳號", "error");
        return false;
    }
    if (!isSupabaseConnected()) {
        showToast("目前離線，群組功能需要網路連線", "error");
        return false;
    }
    return true;
}

function afterGroupChange() {
    renderGroupList();
    updateGroupSwitchButton();
    requestViewRefresh();
}

// ---------- 群組清單 ----------

function renderGroupItem(group) {
    const isActive = group.id === getCurrentGroupId();
    const owner = isGroupOwner(group);
    const joined = isJoinedGroup(group);
    const uncategorized = isUncategorizedGroup(group);
    const canManage = owner && !uncategorized && Boolean(getCurrentUser());

    const badges = uncategorized ? "" : [
        BADGES[group.visibility] || BADGES.private,
        joined ? BADGES.joined : "",
        !owner && !joined ? BADGES.readonly : ""
    ].join("");

    const showInvite = group.visibility === "shared" && group.invite_code && (owner || joined);

    return `
        <div class="group-list-item ${isActive ? "active" : ""}" data-group-id="${escapeHtml(group.id)}">
            <span class="group-list-check" aria-hidden="true">${isActive ? "✓" : ""}</span>
            <button type="button" class="group-list-name" data-action="select" aria-current="${isActive}">
                ${escapeHtml(group.name)} ${badges}
            </button>
            ${showInvite ? `
                <button type="button" class="group-invite-code-btn" data-action="copy" title="點擊複製邀請碼">
                    <span>${escapeHtml(group.invite_code)}</span><span aria-hidden="true">📋</span>
                </button>` : ""}
            ${canManage ? `
                <button type="button" class="group-rename-button" data-action="edit" aria-label="修改「${escapeHtml(group.name)}」" title="修改群組">✏️</button>
                <button type="button" class="group-delete-button" data-action="delete" aria-label="刪除「${escapeHtml(group.name)}」" title="刪除群組">🗑️</button>` : ""}
            ${joined && !owner ? `
                <button type="button" class="group-delete-button" data-action="leave" aria-label="退出「${escapeHtml(group.name)}」" title="退出群組">🚪</button>` : ""}
        </div>
    `;
}

export function renderGroupList() {
    const groupList = document.getElementById("groupList");
    if (!groupList) return;

    const groups = getGroups();
    const mine = groups.filter(g => isUncategorizedGroup(g) || isGroupOwner(g) || isJoinedGroup(g));
    const others = groups.filter(g => !mine.includes(g));
    const publicGroups = others.filter(g => g.visibility === "public");
    // 管理員 / 開發者帳號能看到其他人的私人與共享群組
    const adminVisible = others.filter(g => g.visibility !== "public");

    const section = (title, list) =>
        list.length ? `<div class="group-section-title">${title}</div>${list.map(renderGroupItem).join("")}` : "";

    groupList.innerHTML = [
        section("我的群組", mine),
        section("公開群組", publicGroups),
        section("其他使用者的群組（管理員可見）", adminVisible)
    ].join("");
}

async function handleGroupListClick(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const item = button.closest("[data-group-id]");
    const group = getGroups().find(g => g.id === item?.dataset.groupId);
    if (!group) return;

    const action = button.dataset.action;

    if (action === "select") {
        switchGroup(group.id);
        groupSheetModal.classList.remove("show");
        return;
    }

    if (action === "copy") {
        const ok = await copyToClipboard(group.invite_code);
        showToast(ok ? `✅ 已複製邀請碼：${group.invite_code}` : `邀請碼：${group.invite_code}`, ok ? "success" : "info");
        return;
    }

    if (action === "edit") {
        openGroupForm(group);
        return;
    }

    if (action === "delete") {
        if (!requireCloud()) return;
        const count = getRestaurants().filter(r => String(r.groupId) === String(group.id)).length;
        const ok = await confirmDialog(
            count > 0
                ? `確定要刪除「${group.name}」嗎？\n其中 ${count} 間餐廳不會被刪除，會移到「未分類」。`
                : `確定要刪除「${group.name}」嗎？`,
            { title: "刪除群組", confirmText: "刪除", danger: true }
        );
        if (!ok) return;

        AppLoading.show("正在刪除群組...");
        try {
            const { uncategorizedId } = await deleteGroup(group.id);
            moveRestaurantsLocally(group.id, uncategorizedId);
            showToast(`✅「${group.name}」已刪除`, "success");
            afterGroupChange();
        } catch (error) {
            notifyGroupError(error);
        } finally {
            AppLoading.hide();
        }
        return;
    }

    if (action === "leave") {
        if (!requireCloud()) return;
        const ok = await confirmDialog(`確定要退出「${group.name}」嗎？之後需要邀請碼才能再加入。`, {
            title: "退出群組", confirmText: "退出", danger: true
        });
        if (!ok) return;
        try {
            await leaveGroup(group.id);
            showToast(`已退出「${group.name}」`, "success");
            afterGroupChange();
        } catch (error) {
            notifyGroupError(error);
        }
    }
}

// ---------- 建立 / 修改表單 ----------

function updateInviteCodeVisibility() {
    const shared = groupVisibilitySelect.value === "shared";
    groupInviteCodeField.hidden = !shared;
    if (shared && !groupInviteCodeDisplay.value) {
        groupInviteCodeDisplay.value = generateInviteCode();
    }
}

function openGroupForm(group = null) {
    if (!requireCloud()) return;

    groupForm.reset();
    groupForm.dataset.editingGroupId = group?.id || "";
    groupFormTitle.textContent = group ? "修改群組名稱與設定" : "新增群組";
    submitGroupFormButton.textContent = group ? "儲存" : "建立";
    groupNameInput.value = group?.name || "";
    groupVisibilitySelect.value = group?.visibility || "private";
    groupInviteCodeDisplay.value = group?.invite_code || "";
    updateInviteCodeVisibility();

    groupSheetModal.classList.remove("show");
    groupFormModal.classList.add("show");
    groupNameInput.focus();
}

function closeGroupForm() {
    groupFormModal.classList.remove("show");
    groupForm.reset();
    delete groupForm.dataset.editingGroupId;
}

async function handleGroupFormSubmit(event) {
    event.preventDefault();
    const name = groupNameInput.value.trim();
    const visibility = groupVisibilitySelect.value;
    if (!name) return;

    const editingId = groupForm.dataset.editingGroupId;
    submitGroupFormButton.disabled = true;

    try {
        if (editingId) {
            const group = await updateGroup(editingId, { name, visibility });
            showToast(group.visibility === "shared" ? `✅ 已更新，邀請碼：${group.invite_code}` : "✅ 群組設定已更新", "success");
        } else {
            const group = await createGroup({ name, visibility, inviteCode: groupInviteCodeDisplay.value.trim() });
            showToast(group.visibility === "shared" ? `✅ 群組已建立！邀請碼：${group.invite_code}` : `✅ 已建立並切換到「${name}」`, "success");
            window.dispatchEvent(new CustomEvent("groupSwitched", { detail: { groupId: group.id, groupName: group.name } }));
        }
        closeGroupForm();
        afterGroupChange();
    } catch (error) {
        notifyGroupError(error);
    } finally {
        submitGroupFormButton.disabled = false;
    }
}

// ---------- 加入共享群組 ----------

function toggleJoinSection(open) {
    joinGroupContainer.hidden = !open;
    openJoinGroupButton.hidden = open || !getCurrentUser();
    if (open) joinInviteCodeInput.focus();
    else joinInviteCodeInput.value = "";
}

async function handleJoin() {
    if (!requireCloud()) return;
    const joinButton = document.getElementById("joinGroupButton");
    joinButton.disabled = true;

    try {
        const result = await joinGroupByInviteCode(joinInviteCodeInput.value);
        if (!result.success) {
            showToast(`❌ ${result.message}`, "error");
            return;
        }
        showToast(`✅ 已加入群組：${result.group.name}`, "success");
        toggleJoinSection(false);
        groupSheetModal.classList.remove("show");
        window.dispatchEvent(new CustomEvent("groupSwitched", { detail: { groupId: result.group.id, groupName: result.group.name } }));
        // 需要重新抓這個群組裡的餐廳
        window.dispatchEvent(new Event("dataReloadRequested"));
    } finally {
        joinButton.disabled = false;
    }
}

// ---------- 初始化 ----------

export function initializeGroupManagement() {
    document.getElementById("groupSwitchButton")?.addEventListener("click", () => {
        renderGroupList();
        toggleJoinSection(false);
        groupSheetModal.classList.add("show");
    });

    document.getElementById("closeGroupSheet")?.addEventListener("click", () => groupSheetModal.classList.remove("show"));
    groupSheetModal.addEventListener("click", event => {
        if (event.target === groupSheetModal) groupSheetModal.classList.remove("show");
    });
    document.getElementById("groupList")?.addEventListener("click", handleGroupListClick);

    document.getElementById("addGroupButton")?.addEventListener("click", () => openGroupForm());
    document.getElementById("closeGroupFormModal")?.addEventListener("click", closeGroupForm);
    document.getElementById("cancelGroupFormButton")?.addEventListener("click", closeGroupForm);
    groupFormModal.addEventListener("click", event => {
        if (event.target === groupFormModal) closeGroupForm();
    });
    groupVisibilitySelect.addEventListener("change", updateInviteCodeVisibility);
    groupForm.addEventListener("submit", handleGroupFormSubmit);

    document.getElementById("copyGroupInviteCodeButton")?.addEventListener("click", async () => {
        const code = groupInviteCodeDisplay.value.trim();
        if (!code) return;
        const ok = await copyToClipboard(code);
        showToast(ok ? `✅ 已複製邀請碼：${code}` : `邀請碼：${code}`, ok ? "success" : "info");
    });

    openJoinGroupButton?.addEventListener("click", () => toggleJoinSection(true));
    document.getElementById("cancelJoinGroupButton")?.addEventListener("click", () => toggleJoinSection(false));
    joinInviteCodeInput?.addEventListener("input", event => {
        event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    });
    joinInviteCodeInput?.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            handleJoin();
        }
    });
    document.getElementById("joinGroupButton")?.addEventListener("click", handleJoin);

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape" || document.querySelector(".app-dialog")) return;
        if (groupFormModal.classList.contains("show")) closeGroupForm();
        else groupSheetModal.classList.remove("show");
    });
}
