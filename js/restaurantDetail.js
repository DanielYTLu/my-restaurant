/* ==================================================
   餐廳詳細資訊面板
================================================== */

import { escapeHtml, showToast } from './utils.js';
import { getHoursSummary, getWeeklyHoursText, deleteRestaurant } from './restaurant.js';
import { canEditCurrentGroup } from './group.js';
import { getRestaurantImageSrc } from './image.js';
import { openMenuViewer } from './menu.js';
import { openEditRestaurant } from './restaurantForm.js';
import { confirmDialog, alertDialog } from './dialog.js';
import { requestViewRefresh, cleanDisplayOrder } from './ui.js';
import { getRestaurants } from './restaurant.js';
import { getCurrentUser } from './storage.js';

function isSafeHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
    } catch {
        return false;
    }
}

export async function confirmAndDeleteRestaurant(restaurant) {
    if (!canEditCurrentGroup()) {
        showToast("唯讀模式，無法刪除餐廳", "error");
        return false;
    }

    const ok = await confirmDialog(`確定要刪除「${restaurant.name}」嗎？刪除後無法復原。`, {
        title: "刪除餐廳",
        confirmText: "刪除",
        danger: true
    });
    if (!ok) return false;

    const result = await deleteRestaurant(restaurant.id);
    if (!result.ok) return false;

    cleanDisplayOrder(getRestaurants());
    requestViewRefresh();

    if (result.synced) showToast("✅ 餐廳已刪除", "success");
    else if (getCurrentUser()) showToast("⏳ 已在本機刪除，恢復連線後會同步", "info");
    else showToast("✅ 餐廳已刪除", "success");
    return true;
}

export function showRestaurantDetail(restaurant) {
    document.querySelector(".detail-overlay")?.remove();

    const overlay = document.createElement("div");
    overlay.className = "detail-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", `${restaurant.name} 詳細資訊`);

    const menuCount = (restaurant.menuImages || []).filter(Boolean).length;
    const name = escapeHtml(restaurant.name || "");
    const imageSrc = getRestaurantImageSrc(restaurant.image);
    const canEdit = canEditCurrentGroup();

    overlay.innerHTML = `
        <div class="detail-sheet">
            <div class="detail-header">
                <button type="button" class="detail-close" aria-label="關閉">×</button>
            </div>
            <div class="detail-main-image">
                ${imageSrc ? `<img src="${escapeHtml(imageSrc)}" alt="${name}">` : ""}
            </div>
            <div class="detail-content">
                <div class="detail-title-row">
                    <div>
                        <h2>${name}</h2>
                        <p class="detail-rating">★ ${escapeHtml(restaurant.rating ?? "—")}</p>
                    </div>
                    <span class="tag">${escapeHtml(restaurant.category || "")}</span>
                </div>
                <button type="button" class="detail-menu-button">
                    <div>
                        <strong>📖 查看菜單</strong>
                        <span>${menuCount > 0 ? `${menuCount} 張菜單圖片` : "尚未上傳菜單"}</span>
                    </div>
                    <span aria-hidden="true">›</span>
                </button>
                <div class="info-list">
                    <div class="info-item">
                        <span aria-hidden="true">📍</span>
                        <div><small>地址</small><p>${escapeHtml(restaurant.address || "尚未提供")}</p></div>
                    </div>
                    <button type="button" class="info-item info-item-button detail-hours-button">
                        <span aria-hidden="true">🕒</span>
                        <div><small>營業時間（點擊看整週）</small><p>${escapeHtml(getHoursSummary(restaurant))}</p></div>
                    </button>
                    <div class="info-item">
                        <span aria-hidden="true">📞</span>
                        <div><small>電話</small><p>${escapeHtml(restaurant.phone || "尚未提供")}</p></div>
                    </div>
                </div>
                <div class="description">
                    <h3>我的備註</h3>
                    <p>${escapeHtml(restaurant.description || "尚未填寫備註")}</p>
                </div>
                <div class="detail-actions">
                    <button type="button" class="detail-map-button">🗺️ Google Maps</button>
                    ${canEdit ? `
                        <button type="button" class="detail-edit-button">✏️ 編輯餐廳</button>
                        <button type="button" class="detail-delete-button">🗑️ 刪除餐廳</button>
                    ` : ""}
                </div>
            </div>
        </div>
    `;

    const close = () => {
        overlay.remove();
        document.removeEventListener("keydown", onKeydown);
    };
    const onKeydown = event => {
        if (event.key === "Escape" && !document.querySelector(".app-dialog, .menu-viewer")) close();
    };

    document.body.appendChild(overlay);
    document.addEventListener("keydown", onKeydown);
    overlay.querySelector(".detail-close").focus();

    overlay.querySelector(".detail-close").addEventListener("click", close);
    overlay.addEventListener("click", event => {
        if (event.target === overlay) close();
    });

    overlay.querySelector(".detail-menu-button").addEventListener("click", () => {
        if (menuCount === 0) {
            showToast("這間餐廳還沒有菜單圖片", "info");
            return;
        }
        close();
        openMenuViewer(restaurant);
    });

    overlay.querySelector(".detail-hours-button").addEventListener("click", () => {
        alertDialog(getWeeklyHoursText(restaurant), `${restaurant.name}・營業時間`);
    });

    overlay.querySelector(".detail-map-button").addEventListener("click", () => {
        if (restaurant.maps && isSafeHttpUrl(restaurant.maps)) {
            window.open(restaurant.maps, "_blank", "noopener");
        } else if (restaurant.address) {
            window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(restaurant.address)}`, "_blank", "noopener");
        } else {
            showToast("尚未設定 Google Maps 或地址", "info");
        }
    });

    overlay.querySelector(".detail-edit-button")?.addEventListener("click", () => {
        close();
        openEditRestaurant(restaurant);
    });

    overlay.querySelector(".detail-delete-button")?.addEventListener("click", async () => {
        if (await confirmAndDeleteRestaurant(restaurant)) close();
    });
}
