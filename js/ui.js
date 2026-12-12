/* ==================================================
   UI：餐廳卡片、空狀態、顯示設定、卡片排序
   （不再 import app.js，消除循環相依；需要重繪時發出事件）
================================================== */

import { escapeHtml, showToast } from './utils.js';
import { getHoursSummary, getWeeklyHoursText, toggleFavorite, getRestaurants } from './restaurant.js';
import { getGroupFilteredRestaurants, getCurrentGroupId, getCurrentGroupName, canEditCurrentGroup } from './group.js';
import { changeTheme, getCurrentTheme } from './theme.js';
import { loadDisplaySettings, saveDisplaySettings, getCurrentUser } from './storage.js';
import { ALL_CATEGORIES, DISPLAY_SETTINGS_DEFAULTS } from './config.js';
import { getRestaurantImageSrc } from './image.js';
import { alertDialog } from './dialog.js';
import { startTutorial } from './tutorial.js';

const restaurantList = document.getElementById("restaurantList");

let displaySettings = structuredClone(DISPLAY_SETTINGS_DEFAULTS);

// 請 view.js 依目前分類 / 搜尋重新渲染
export function requestViewRefresh() {
    window.dispatchEvent(new Event("viewRefreshRequested"));
}

// ---------- 顯示設定 ----------

export async function reloadDisplaySettings(options) {
    displaySettings = await loadDisplaySettings(options);
    applyDisplaySettings();
    updateDisplaySettingsControls();
}

export function getDisplaySettings() {
    return displaySettings;
}

function updateDisplaySettings(patch) {
    displaySettings = { ...displaySettings, ...patch };
    saveDisplaySettings(displaySettings);
    applyDisplaySettings();
    updateDisplaySettingsControls();
}

export function applyDisplaySettings() {
    document.body.classList.remove(
        "font-extra-small", "font-small", "font-medium", "font-large", "font-extra-large"
    );
    document.body.classList.add(`font-${displaySettings.fontSize}`);
    restaurantList?.classList.toggle("list-view", displaySettings.viewMode === "list");
}

export function getOrderedRestaurants(source) {
    const orderForGroup = displaySettings.customOrder?.[getCurrentGroupId()] || [];
    const available = new Map(source.map(r => [String(r.id), r]));
    const ordered = orderForGroup.map(id => available.get(String(id))).filter(Boolean);
    const orderedIds = new Set(ordered.map(r => String(r.id)));
    return ordered.concat(source.filter(r => !orderedIds.has(String(r.id))));
}

// 移除已不存在的餐廳 ID；只有真的有變動才儲存（避免每次開啟都寫雲端）
export function cleanDisplayOrder(restaurants) {
    const existingIds = new Set(restaurants.map(r => String(r.id)));
    let changed = false;

    Object.entries(displaySettings.customOrder || {}).forEach(([groupId, ids]) => {
        const cleaned = ids.filter(id => existingIds.has(String(id)));
        if (cleaned.length !== ids.length) {
            displaySettings.customOrder[groupId] = cleaned;
            changed = true;
        }
    });

    if (changed) saveDisplaySettings(displaySettings);
}

// 離線新增的餐廳同步後換了 ID：排序也跟著換
export function remapOrderId(oldId, newId) {
    let changed = false;
    Object.values(displaySettings.customOrder || {}).forEach(ids => {
        const index = ids.indexOf(String(oldId));
        if (index !== -1) {
            ids[index] = String(newId);
            changed = true;
        }
    });
    if (changed) saveDisplaySettings(displaySettings);
}

// ---------- 卡片 ----------

export function renderRestaurants(restaurantData) {
    if (!restaurantList) return;
    restaurantList.innerHTML = "";
    applyDisplaySettings();

    const visibleRestaurants = getOrderedRestaurants(getGroupFilteredRestaurants(restaurantData));

    if (visibleRestaurants.length === 0) {
        renderEmptyState();
        return;
    }

    const fragment = document.createDocumentFragment();
    visibleRestaurants.forEach(restaurant => fragment.appendChild(createRestaurantCard(restaurant)));
    restaurantList.appendChild(fragment);
}

function updateFavoriteButton(button, restaurant) {
    const liked = restaurant.favorite === true;
    button.classList.toggle("liked", liked);
    button.textContent = liked ? "♥" : "♡";
    button.setAttribute("aria-pressed", String(liked));
    button.setAttribute("aria-label", `${liked ? "取消收藏" : "收藏"} ${restaurant.name}`);
}

function createRestaurantCard(restaurant) {
    const article = document.createElement("article");
    article.className = "restaurant-card";
    article.dataset.id = String(restaurant.id);

    const menuCount = (restaurant.menuImages || []).filter(Boolean).length;
    const phoneDisplay = restaurant.phone || "";
    const phoneTel = phoneDisplay.replace(/[^\d+]/g, "");
    const imageSrc = getRestaurantImageSrc(restaurant.image);
    const safeName = escapeHtml(restaurant.name || "");
    // 只有登入的使用者才會同步；訪客的資料本來就只存在本機
    const isPending = Boolean(getCurrentUser()) && String(restaurant.id).startsWith("local-");

    article.innerHTML = `
        <div class="restaurant-image">
            ${imageSrc
                ? `<img src="${escapeHtml(imageSrc)}" alt="${safeName}" class="restaurant-card-image" loading="lazy">
                   <div class="restaurant-image-placeholder" hidden><span>🍽️</span><small>圖片無法顯示</small></div>`
                : `<div class="restaurant-image-placeholder"><span>🍽️</span><small>尚未提供圖片</small></div>`}
            <button type="button" class="favorite"></button>
            ${isPending ? `<span class="pending-sync-badge" title="尚未同步到雲端">⏳ 待同步</span>` : ""}
        </div>
        <div class="restaurant-content">
            <div class="restaurant-title">
                <div>
                    <h2>${safeName}</h2>
                    <p class="rating">★ ${escapeHtml(restaurant.rating ?? "—")}</p>
                </div>
                <span class="tag">${escapeHtml(restaurant.category || "")}</span>
            </div>
            <p class="location">📍 ${escapeHtml(restaurant.address || "尚未提供地址")}</p>
            <button type="button" class="hours">${escapeHtml(getHoursSummary(restaurant))}</button>
            ${phoneDisplay
                ? `<a href="tel:${escapeHtml(phoneTel)}" class="restaurant-phone" aria-label="撥打 ${escapeHtml(phoneDisplay)}">📞 ${escapeHtml(phoneDisplay)}</a>`
                : ""}
            <div class="card-actions">
                <button type="button" class="menu-button">📖 菜單${menuCount > 0 ? ` · ${menuCount} 張` : ""}</button>
                <button type="button" class="view-button">查看資訊</button>
            </div>
        </div>
    `;

    const cardImage = article.querySelector(".restaurant-image img");
    cardImage?.addEventListener("error", () => {
        cardImage.hidden = true;
        cardImage.nextElementSibling?.removeAttribute("hidden");
    });

    const favoriteButton = article.querySelector(".favorite");
    updateFavoriteButton(favoriteButton, restaurant);
    favoriteButton.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();

        const liked = await toggleFavorite(restaurant.id);
        if (liked === null) return;
        updateFavoriteButton(favoriteButton, restaurant);
        favoriteButton.classList.remove("favorite-pop");
        void favoriteButton.offsetWidth;
        favoriteButton.classList.add("favorite-pop");
        showToast(liked ? "♥ 已加入收藏" : "♡ 已取消收藏", "success");

        if (document.querySelector(".category.active")?.dataset.category === "收藏") {
            requestViewRefresh();
        }
    });

    article.querySelector(".menu-button").addEventListener("click", () => {
        window.dispatchEvent(new CustomEvent("openMenuViewer", { detail: { restaurant } }));
    });

    article.querySelector(".hours").addEventListener("click", () => {
        alertDialog(getWeeklyHoursText(restaurant), `${restaurant.name}・營業時間`);
    });

    article.querySelector(".view-button").addEventListener("click", () => {
        window.dispatchEvent(new CustomEvent("showRestaurantDetail", { detail: { restaurant } }));
    });

    return article;
}

export function renderEmptyState() {
    const keyword = document.getElementById("searchInput")?.value.trim() || "";
    const activeCategory = document.querySelector(".category.active")?.dataset.category || "全部";
    const isSearchEmpty = keyword.length > 0;
    const isFavoriteEmpty = activeCategory === "收藏";
    const isCategoryEmpty = !isFavoriteEmpty && activeCategory !== "全部";

    let icon = "🏪";
    let title = "還沒有店家";
    let description = "新增你常去的店家，開始建立自己的店家清單";
    let action = canEditCurrentGroup() ? { key: "add", text: "＋ 新增店家" } : null;

    if (isSearchEmpty) {
        icon = "🔍";
        title = "找不到店家";
        description = `沒有符合「${escapeHtml(keyword)}」的結果`;
        action = { key: "clear-search", text: "清除搜尋" };
    } else if (isFavoriteEmpty) {
        icon = "♡";
        title = "還沒有收藏";
        description = "點擊店家上的愛心，收藏喜歡的店家";
        action = { key: "all", text: "查看全部店家" };
    } else if (isCategoryEmpty) {
        icon = "🍽️";
        title = `「${escapeHtml(activeCategory)}」還沒有店家`;
        description = "換個分類看看，或新增一間";
        action = { key: "all", text: "查看全部店家" };
    } else if (!canEditCurrentGroup()) {
        description = "這個群組目前沒有店家";
    }

    restaurantList.innerHTML = `
        <div class="empty-state">
            <div class="empty-icon">${icon}</div>
            <h2>${title}</h2>
            <p>${description}</p>
            ${action ? `<button type="button" class="empty-state-button" data-empty-action="${action.key}">${action.text}</button>` : ""}
        </div>
    `;

    restaurantList.querySelector("[data-empty-action]")?.addEventListener("click", event => {
        const key = event.currentTarget.dataset.emptyAction;
        if (key === "add") {
            document.getElementById("addRestaurantButton")?.click();
        } else if (key === "clear-search") {
            document.getElementById("clearSearchButton")?.click();
        } else {
            document.querySelector('[data-category="全部"]')?.click();
        }
    });
}

export function showSkeletonLoading() {
    if (!restaurantList) return;
    restaurantList.innerHTML = Array.from({ length: 3 }, () => `
        <article class="skeleton-card" aria-hidden="true">
            <div class="skeleton-block skeleton-image"></div>
            <div class="skeleton-content">
                <div class="skeleton-block skeleton-title"></div>
                <div class="skeleton-block skeleton-line"></div>
                <div class="skeleton-block skeleton-line short"></div>
            </div>
        </article>
    `).join("");
}

// 依目前群組更新標題列與可編輯狀態
export function updateGroupSwitchButton() {
    const label = document.getElementById("groupSwitchLabel");
    const addRestaurantButton = document.getElementById("addRestaurantButton");
    const editOrderButton = document.getElementById("editOrderButton");
    const canEdit = canEditCurrentGroup();

    if (label) label.textContent = `${getCurrentGroupName()}${canEdit ? "" : " 👁️ 唯讀"}`;
    if (addRestaurantButton) addRestaurantButton.hidden = !canEdit;
    if (editOrderButton) editOrderButton.hidden = !canEdit;
}

export function finishAppStartup() {
    const splash = document.getElementById("appSplash");
    if (!splash) return;

    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    if (!isStandalone) {
        splash.remove();
        return;
    }

    splash.classList.add("is-leaving");
    splash.addEventListener("animationend", () => splash.remove(), { once: true });
}

// ---------- 設定視窗 ----------

function openModal(modal) {
    modal?.classList.add("show");
}

function closeModal(modal) {
    modal?.classList.remove("show");
}

export function initializeDisplaySettings() {
    const displaySettingsModal = document.getElementById("displaySettingsModal");
    const orderSettingsModal = document.getElementById("orderSettingsModal");
    const categoryVisibilityModal = document.getElementById("categoryVisibilityModal");

    document.getElementById("authSettingsButton")?.addEventListener("click", event => {
        event.stopPropagation();
        updateDisplaySettingsControls();
        openModal(displaySettingsModal);
    });

    document.getElementById("closeDisplaySettings")?.addEventListener("click", () => closeModal(displaySettingsModal));
    displaySettingsModal?.addEventListener("click", event => {
        if (event.target === displaySettingsModal) closeModal(displaySettingsModal);
    });

    document.querySelectorAll("#fontSizeOptions button").forEach(button => {
        button.addEventListener("click", () => updateDisplaySettings({ fontSize: button.dataset.fontSize }));
    });

    document.querySelectorAll("#viewModeOptions button").forEach(button => {
        button.addEventListener("click", () => {
            updateDisplaySettings({ viewMode: button.dataset.viewMode });
            requestViewRefresh();
        });
    });

    document.querySelectorAll("#themeOptions button").forEach(button => {
        button.addEventListener("click", () => {
            changeTheme(button.dataset.themeMode);
            updateDisplaySettingsControls();
        });
    });

    // 分類管理
    const saveCategoryVisibility = () => {
        const checked = categoryVisibilityModal.querySelectorAll(".category-visibility-checkbox:checked");
        updateDisplaySettings({ visibleCategories: [...checked].map(cb => cb.value) });
        window.dispatchEvent(new Event("categoriesChanged"));
        closeModal(categoryVisibilityModal);
    };

    document.getElementById("editCategoryVisibilityButton")?.addEventListener("click", event => {
        event.stopPropagation();
        closeModal(displaySettingsModal);
        renderCategoryVisibilityManager();
        openModal(categoryVisibilityModal);
    });
    document.getElementById("finishCategoryVisibilityButton")?.addEventListener("click", saveCategoryVisibility);
    categoryVisibilityModal?.addEventListener("click", event => {
        if (event.target === categoryVisibilityModal) saveCategoryVisibility();
    });

    // 卡片排序
    document.getElementById("editOrderButton")?.addEventListener("click", () => {
        closeModal(displaySettingsModal);
        renderOrderEditor();
        openModal(orderSettingsModal);
    });
    document.getElementById("finishOrderButton")?.addEventListener("click", () => {
        const ids = [...document.querySelectorAll("#orderList [data-order-id]")].map(item => item.dataset.orderId);
        updateDisplaySettings({ customOrder: { ...displaySettings.customOrder, [getCurrentGroupId()]: ids } });
        closeModal(orderSettingsModal);
        requestViewRefresh();
    });

    document.getElementById("authTutorialButton")?.addEventListener("click", startTutorial);

    // Esc 關閉最上層的設定視窗
    document.addEventListener("keydown", event => {
        if (event.key !== "Escape" || document.querySelector(".app-dialog")) return;
        [categoryVisibilityModal, orderSettingsModal, displaySettingsModal].find(m => m?.classList.contains("show"))
            ?.classList.remove("show");
    });

    updateDisplaySettingsControls();
}

function updateDisplaySettingsControls() {
    document.querySelectorAll("#fontSizeOptions button").forEach(button => {
        button.classList.toggle("active", button.dataset.fontSize === displaySettings.fontSize);
    });
    document.querySelectorAll("#viewModeOptions button").forEach(button => {
        button.classList.toggle("active", button.dataset.viewMode === displaySettings.viewMode);
    });
    document.querySelectorAll("#themeOptions button").forEach(button => {
        button.classList.toggle("active", button.dataset.themeMode === getCurrentTheme());
    });
}

function renderCategoryVisibilityManager() {
    const grid = document.getElementById("categoryVisibilityManager");
    if (!grid) return;

    const visibleSet = new Set(displaySettings.visibleCategories || []);
    grid.innerHTML = ALL_CATEGORIES.map(cat => `
        <label class="category-visibility-item">
            <input type="checkbox" value="${escapeHtml(cat.name)}" ${visibleSet.has(cat.name) ? "checked" : ""} class="category-visibility-checkbox">
            <span>${cat.icon} ${escapeHtml(cat.name)}</span>
        </label>
    `).join("");
}

function renderOrderEditor() {
    const orderList = document.getElementById("orderList");
    const ordered = getOrderedRestaurants(getGroupFilteredRestaurants(getRestaurants()));

    if (ordered.length === 0) {
        orderList.innerHTML = `<p class="order-empty">這個群組還沒有餐廳可以排序</p>`;
        return;
    }

    orderList.innerHTML = ordered.map((restaurant, index) => `
        <div class="order-item" draggable="true" data-order-id="${escapeHtml(restaurant.id)}">
            <span class="order-drag-handle" aria-hidden="true">☰</span>
            <span class="order-item-name">${escapeHtml(restaurant.name || "未命名餐廳")}</span>
            <button type="button" class="order-move-button" data-direction="up" ${index === 0 ? "disabled" : ""} aria-label="上移">↑</button>
            <button type="button" class="order-move-button" data-direction="down" ${index === ordered.length - 1 ? "disabled" : ""} aria-label="下移">↓</button>
        </div>
    `).join("");

    const refreshButtons = () => {
        const items = [...orderList.querySelectorAll(".order-item")];
        items.forEach((item, index) => {
            item.querySelector('[data-direction="up"]').disabled = index === 0;
            item.querySelector('[data-direction="down"]').disabled = index === items.length - 1;
        });
    };

    orderList.querySelectorAll(".order-move-button").forEach(button => {
        button.addEventListener("click", () => {
            const item = button.closest(".order-item");
            const up = button.dataset.direction === "up";
            const target = up ? item.previousElementSibling : item.nextElementSibling;
            if (!target) return;
            up ? orderList.insertBefore(item, target) : orderList.insertBefore(target, item);
            refreshButtons();
            button.focus();
        });
    });

    let draggedItem = null;
    orderList.querySelectorAll(".order-item").forEach(item => {
        item.addEventListener("dragstart", () => {
            draggedItem = item;
            item.classList.add("is-dragging");
        });
        item.addEventListener("dragend", () => {
            item.classList.remove("is-dragging");
            draggedItem = null;
            refreshButtons();
        });
        item.addEventListener("dragover", event => {
            event.preventDefault();
            if (draggedItem && draggedItem !== item) {
                const rect = item.getBoundingClientRect();
                const after = event.clientY > rect.top + rect.height / 2;
                orderList.insertBefore(draggedItem, after ? item.nextSibling : item);
            }
        });
    });
}
