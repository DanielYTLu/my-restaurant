/* ==================================================
   新增 / 編輯餐廳表單
   - 營業時間編輯器（含快速套用與複製）
   - 圖片處理、送出、Google Maps 分享連結自動帶入
================================================== */

import { WEEK_DAYS, HOURS_DAY_PRESETS, HOURS_TIME_PRESETS } from './config.js';
import {
    normalizeWeeklyHours,
    createEmptyWeeklyHours,
    findRestaurant,
    saveRestaurant
} from './restaurant.js';
import { getCurrentGroupId, canEditCurrentGroup } from './group.js';
import { getCurrentUser } from './storage.js';
import { isSupabaseConnected } from './supabase.js';
import {
    initializeRestaurantImageUpload,
    initializeMenuPreview,
    updateRestaurantImagePreview,
    updateMenuPreview,
    resolveImageFile
} from './image.js';
import { showToast, escapeHtml } from './utils.js';
import { alertDialog } from './dialog.js';
import AppLoading from './loading.js';
import { requestViewRefresh } from './ui.js';

const restaurantModal = document.getElementById("restaurantModal");
const restaurantForm = document.getElementById("restaurantForm");

// ---------- 營業時間 ----------

function setDayRow(row, { open, start, end }) {
    const toggle = row.querySelector(".hours-open-toggle");
    toggle.dataset.open = String(open);
    toggle.classList.toggle("is-open", open);
    toggle.textContent = open ? "🟢 營業" : "⚪ 公休";
    toggle.setAttribute("aria-pressed", String(open));
    row.querySelector(".hours-time-fields").hidden = !open;
    if (start !== undefined) row.querySelector(".hours-start").value = start;
    if (end !== undefined) row.querySelector(".hours-end").value = end;
}

function renderWeeklyHoursEditor(value = null) {
    const editor = document.getElementById("weeklyHoursEditor");
    const quickDays = document.getElementById("quickHoursDays");
    if (!editor || !quickDays) return;

    const weeklyHours = normalizeWeeklyHours(value);

    editor.innerHTML = WEEK_DAYS.map(day => `
        <div class="hours-day-row" data-day="${day.key}">
            <span class="hours-day-name">星期${day.label}</span>
            <button type="button" class="hours-open-toggle"></button>
            <div class="hours-time-fields">
                <input type="time" class="hours-start" aria-label="星期${day.label} 開始時間">
                <span>～</span>
                <input type="time" class="hours-end" aria-label="星期${day.label} 結束時間">
            </div>
            <button type="button" class="hours-copy-button" title="把這天的時間套用到其他天" aria-label="複製星期${day.label}的時間到全部">⧉</button>
        </div>
    `).join("");

    editor.querySelectorAll(".hours-day-row").forEach(row => {
        setDayRow(row, weeklyHours[row.dataset.day]);
    });

    quickDays.innerHTML = `
        <div class="hours-preset-row">
            ${HOURS_DAY_PRESETS.map((preset, i) => `<button type="button" class="hours-chip" data-day-preset="${i}">${preset.label}</button>`).join("")}
        </div>
        <div class="hours-day-checks">
            ${WEEK_DAYS.map(day => `
                <label class="quick-day-item">
                    <input type="checkbox" value="${day.key}">
                    <span>${day.label}</span>
                </label>
            `).join("")}
        </div>
    `;
}

function readWeeklyHoursFromEditor() {
    const weeklyHours = createEmptyWeeklyHours();

    document.querySelectorAll(".hours-day-row").forEach(row => {
        const open = row.querySelector(".hours-open-toggle").dataset.open === "true";
        const start = row.querySelector(".hours-start").value;
        const end = row.querySelector(".hours-end").value;

        // 允許跨夜營業（例如 18:00～02:00），只擋掉缺漏或起訖相同
        if (open && (!start || !end || start === end)) {
            throw new Error(`${row.querySelector(".hours-day-name").textContent} 的營業時間不完整`);
        }

        weeklyHours[row.dataset.day] = { open, start: open ? start : "", end: open ? end : "" };
    });

    return weeklyHours;
}

function initializeWeeklyHours() {
    const editor = document.getElementById("weeklyHoursEditor");
    const quickDays = document.getElementById("quickHoursDays");

    // 時段範本
    const timePresetBox = document.createElement("div");
    timePresetBox.className = "hours-preset-row";
    timePresetBox.innerHTML = HOURS_TIME_PRESETS.map((preset, i) =>
        `<button type="button" class="hours-chip" data-time-preset="${i}">${escapeHtml(preset.label)}</button>`
    ).join("");
    document.querySelector(".hours-quick-times")?.before(timePresetBox);

    timePresetBox.addEventListener("click", event => {
        const button = event.target.closest("[data-time-preset]");
        if (!button) return;
        const preset = HOURS_TIME_PRESETS[Number(button.dataset.timePreset)];
        document.getElementById("quickHoursStart").value = preset.start;
        document.getElementById("quickHoursEnd").value = preset.end;
    });

    // 星期範本：勾選對應的日期
    quickDays?.addEventListener("click", event => {
        const button = event.target.closest("[data-day-preset]");
        if (!button) return;
        const days = new Set(HOURS_DAY_PRESETS[Number(button.dataset.dayPreset)].days);
        quickDays.querySelectorAll('input[type="checkbox"]').forEach(input => {
            input.checked = days.has(input.value);
        });
    });

    // 營業 / 公休切換、複製某天到全部（事件委派）
    editor?.addEventListener("click", event => {
        const row = event.target.closest(".hours-day-row");
        if (!row) return;

        if (event.target.closest(".hours-open-toggle")) {
            const isOpen = row.querySelector(".hours-open-toggle").dataset.open !== "true";
            setDayRow(row, { open: isOpen });
            if (isOpen && !row.querySelector(".hours-start").value) {
                row.querySelector(".hours-start").value = "11:00";
                row.querySelector(".hours-end").value = "20:00";
            }
        }

        if (event.target.closest(".hours-copy-button")) {
            const source = {
                open: row.querySelector(".hours-open-toggle").dataset.open === "true",
                start: row.querySelector(".hours-start").value,
                end: row.querySelector(".hours-end").value
            };
            editor.querySelectorAll(".hours-day-row").forEach(other => setDayRow(other, source));
            showToast(`已把${row.querySelector(".hours-day-name").textContent}的時間套用到每一天`, "success");
        }
    });

    document.getElementById("applyQuickHours")?.addEventListener("click", () => {
        const selectedDays = [...document.querySelectorAll("#quickHoursDays input:checked")].map(input => input.value);
        const start = document.getElementById("quickHoursStart").value;
        const end = document.getElementById("quickHoursEnd").value;

        if (selectedDays.length === 0) {
            showToast("請先選擇要套用的日期", "error");
            return;
        }
        if (!start || !end || start === end) {
            showToast("請設定正確的開始與結束時間", "error");
            return;
        }

        selectedDays.forEach(dayKey => {
            const row = document.querySelector(`.hours-day-row[data-day="${dayKey}"]`);
            if (row) setDayRow(row, { open: true, start, end });
        });
        showToast(`已套用到 ${selectedDays.length} 天`, "success");
    });

    renderWeeklyHoursEditor();
}

// ---------- 開關表單 ----------

function setModalTitle(text) {
    const title = restaurantModal.querySelector(".modal-header h2");
    if (title) title.textContent = text;
}

function resetImageInputs() {
    document.getElementById("restaurantImage").value = "";
    document.getElementById("restaurantImage").dataset.imageRemoved = "false";
    [1, 2, 3].forEach(n => {
        const input = document.getElementById(`restaurantMenu${n}`);
        input.value = "";
        input.dataset.menuRemoved = "false";
    });
}

export function closeRestaurantModal() {
    restaurantModal.classList.remove("show");
    restaurantForm.reset();
    resetImageInputs();
    delete restaurantForm.dataset.editingId;
    updateRestaurantImagePreview("");
    [1, 2, 3].forEach(n => updateMenuPreview(n, ""));
    renderWeeklyHoursEditor();
}

export function openAddRestaurantModal() {
    if (!canEditCurrentGroup()) {
        showToast("目前群組為唯讀，無法新增餐廳", "error");
        return false;
    }
    closeRestaurantModal();
    setModalTitle("新增餐廳");
    restaurantModal.classList.add("show");
    document.getElementById("restaurantName").focus();
    return true;
}

export function openEditRestaurant(restaurant) {
    restaurantForm.reset();
    resetImageInputs();
    restaurantForm.dataset.editingId = restaurant.id;
    setModalTitle("編輯餐廳");

    document.getElementById("restaurantName").value = restaurant.name || "";
    document.getElementById("restaurantCategory").value = restaurant.category || "";
    document.getElementById("restaurantRating").value = restaurant.rating ?? "";
    document.getElementById("restaurantPhone").value = restaurant.phone || "";
    document.getElementById("restaurantAddress").value = restaurant.address || "";
    document.getElementById("restaurantMaps").value = restaurant.maps || "";
    document.getElementById("restaurantDescription").value = restaurant.description || "";
    renderWeeklyHoursEditor(restaurant.hours);

    updateRestaurantImagePreview(restaurant.image || "");
    const menuImages = restaurant.menuImages || [];
    [1, 2, 3].forEach(n => updateMenuPreview(n, menuImages[n - 1] || ""));

    restaurantModal.classList.add("show");
}

// ---------- 送出 ----------

async function collectRestaurantImages(existing) {
    const canUpload = Boolean(getCurrentUser()) && isSupabaseConnected();
    const imageInput = document.getElementById("restaurantImage");
    const imageFile = imageInput.files?.[0] || null;

    let image = existing?.image || "";
    if (imageFile) {
        image = await resolveImageFile(imageFile, { canUpload });
    } else if (imageInput.dataset.imageRemoved === "true") {
        image = "";
    }

    const existingMenus = existing?.menuImages || [];
    const menuImages = [];
    for (let i = 1; i <= 3; i++) {
        const input = document.getElementById(`restaurantMenu${i}`);
        const file = input.files?.[0] || null;
        if (file) {
            menuImages.push(await resolveImageFile(file, { canUpload }));
        } else if (input.dataset.menuRemoved !== "true" && existingMenus[i - 1]) {
            menuImages.push(existingMenus[i - 1]);
        }
    }

    return { image, menuImages };
}

function isValidMapsUrl(value) {
    if (!value) return true;
    try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
    } catch {
        return false;
    }
}

async function handleSubmit(event) {
    event.preventDefault();

    if (!canEditCurrentGroup()) {
        showToast("唯讀模式，無法儲存餐廳", "error");
        return;
    }

    const editingId = restaurantForm.dataset.editingId || null;
    const existing = editingId ? findRestaurant(editingId) : null;
    const maps = document.getElementById("restaurantMaps").value.trim();

    let hours;
    try {
        hours = readWeeklyHoursFromEditor();
    } catch (error) {
        showToast(error.message, "error");
        return;
    }

    if (!isValidMapsUrl(maps)) {
        showToast("Google Maps 網址格式不正確", "error");
        return;
    }

    const ratingValue = document.getElementById("restaurantRating").value;
    const submitButton = restaurantForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    AppLoading.show(editingId ? "正在更新餐廳..." : "正在新增餐廳...");

    try {
        const { image, menuImages } = await collectRestaurantImages(existing);

        const data = {
            name: document.getElementById("restaurantName").value.trim(),
            category: document.getElementById("restaurantCategory").value,
            rating: ratingValue === "" ? null : Math.min(5, Math.max(0, Number(ratingValue))),
            image,
            phone: document.getElementById("restaurantPhone").value.trim(),
            address: document.getElementById("restaurantAddress").value.trim(),
            hours,
            maps,
            menuImages,
            description: document.getElementById("restaurantDescription").value.trim(),
            groupId: existing?.groupId || getCurrentGroupId()
        };

        const { synced } = await saveRestaurant(data, editingId);

        closeRestaurantModal();
        requestViewRefresh();
        window.scrollTo({ top: 0, behavior: "smooth" });

        if (synced) {
            showToast(editingId ? "✅ 餐廳資料已更新" : "✅ 餐廳已新增", "success");
        } else if (getCurrentUser()) {
            showToast("⏳ 目前離線，已存在本機，恢復連線後會自動同步", "info");
        } else {
            showToast("💾 已儲存在這台裝置", "success");
        }
    } catch (error) {
        console.error("❌ 儲存餐廳失敗：", error);
        const message = error.code === "42501"
            ? "沒有權限把餐廳存到這個群組"
            : error.message || String(error);
        alertDialog(`儲存失敗：${message}`, "無法儲存");
    } finally {
        submitButton.disabled = false;
        AppLoading.hide(200);
    }
}

// ---------- Web Share Target：從 Google Maps 分享連結 ----------

export async function handleShareTarget() {
    const urlParams = new URLSearchParams(window.location.search);
    // manifest.json 的 share_target 參數為 name / description / url
    const shared = urlParams.get("url") || urlParams.get("description") || urlParams.get("name");
    if (!shared) return;

    window.history.replaceState({}, document.title, window.location.pathname);

    const link = shared.match(/https?:\/\/\S+/)?.[0] || "";
    if (!link || !(link.includes("maps.app.goo.gl") || link.includes("google.com/maps") || link.includes("goo.gl/maps"))) {
        return;
    }

    if (!openAddRestaurantModal()) return;
    document.getElementById("restaurantMaps").value = link;
    const sharedName = urlParams.get("name");
    if (sharedName && !sharedName.includes("http")) {
        document.getElementById("restaurantName").value = sharedName;
    }

    AppLoading.show("正在讀取地圖資訊...");
    try {
        const response = await fetch(`/api/parse-map?url=${encodeURIComponent(link)}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        if (data.name) document.getElementById("restaurantName").value = data.name;
        if (data.address) document.getElementById("restaurantAddress").value = data.address;
        if (data.phone) document.getElementById("restaurantPhone").value = data.phone;
        showToast("已自動帶入餐廳資訊，請確認後儲存", "success");
    } catch (error) {
        console.warn("Share Target 解析失敗：", error);
        showToast("無法自動帶入餐廳資訊，請手動填寫", "info");
    } finally {
        AppLoading.hide();
    }
}

// ---------- 初始化 ----------

export function initializeRestaurantForm() {
    initializeRestaurantImageUpload();
    initializeMenuPreview();
    initializeWeeklyHours();

    document.getElementById("addRestaurantButton")?.addEventListener("click", openAddRestaurantModal);
    document.getElementById("closeModal")?.addEventListener("click", closeRestaurantModal);

    restaurantModal?.addEventListener("click", event => {
        if (event.target === restaurantModal) closeRestaurantModal();
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && restaurantModal.classList.contains("show") && !document.querySelector(".app-dialog")) {
            closeRestaurantModal();
        }
    });

    restaurantForm?.addEventListener("submit", handleSubmit);
}
