/* ==================================================
   Image Processing Module
================================================== */

import { IMAGE_CONFIG, SUPABASE_IMAGE_BUCKET } from './config.js';
import { getCurrentUser } from './storage.js';
import { supabaseClient } from './supabase.js';
import { escapeHtml, showToast, log } from './utils.js';

const restaurantImageInput = document.getElementById("restaurantImage");
const restaurantImagePreview = document.getElementById("restaurantImagePreview");

// 讀取並壓縮圖片，回傳 JPEG Data URL
export function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        const imageUrl = URL.createObjectURL(file);

        image.addEventListener("load", () => {
            const ratio = Math.min(1, IMAGE_CONFIG.MAX_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
            canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(imageUrl);
            resolve(canvas.toDataURL("image/jpeg", IMAGE_CONFIG.QUALITY));
        });

        image.addEventListener("error", () => {
            URL.revokeObjectURL(imageUrl);
            reject(new Error("圖片無法讀取"));
        });

        image.src = imageUrl;
    });
}

function dataUrlToFile(dataUrl, fileName) {
    const [header, base64] = dataUrl.split(",");
    const mime = header.match(/data:(.*?);/)?.[1] || "image/jpeg";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], fileName, { type: mime });
}

export function isDataUrl(value) {
    return typeof value === "string" && value.startsWith("data:image/");
}

// 上傳到 Supabase Storage，回傳公開網址；失敗時丟出錯誤
export async function uploadImageToSupabaseStorage(file) {
    const currentUser = getCurrentUser();
    if (!currentUser) {
        throw new Error("User not authenticated");
    }

    const safeName = (file.name || "image").replace(/\.[^.]+$/, "").replace(/[^\w-]/g, "_").slice(0, 40);
    const filePath = `${currentUser.id}/${Date.now()}-${safeName}.jpg`;

    const { error } = await supabaseClient.storage
        .from(SUPABASE_IMAGE_BUCKET)
        .upload(filePath, file, { contentType: file.type || "image/jpeg" });

    if (error) throw error;

    const { data: { publicUrl } } = supabaseClient.storage
        .from(SUPABASE_IMAGE_BUCKET)
        .getPublicUrl(filePath);

    return publicUrl;
}

// 把 Data URL 上傳到雲端；不能上傳時原樣回傳（之後再同步）
export async function uploadDataUrlIfPossible(value, { canUpload }) {
    if (!isDataUrl(value) || !canUpload) return value;
    try {
        return await uploadImageToSupabaseStorage(dataUrlToFile(value, "image.jpg"));
    } catch (error) {
        console.warn("⚠️ 圖片上傳失敗，暫時以本機圖片保存：", error);
        return value;
    }
}

// 壓縮使用者選取的圖片，能上傳就上傳，否則先存 Data URL
export async function resolveImageFile(file, { canUpload }) {
    const dataUrl = await readFileAsDataUrl(file);
    return uploadDataUrlIfPossible(dataUrl, { canUpload });
}

// 正規化各種歷史格式的圖片來源
export function getRestaurantImageSrc(image) {
    if (!image) return "";

    image = String(image).trim();
    if (!image) return "";

    if (image.startsWith("data:image/")) return image;
    if (image.startsWith("http://") || image.startsWith("https://") || image.startsWith("blob:")) return image;
    if (image.startsWith("file:///") || image.startsWith("C:\\fakepath\\") || image.startsWith("C:/fakepath/")) return "";

    if (image.startsWith("/9j/") || image.startsWith("/9J/")) return `data:image/jpeg;base64,${image}`;
    if (image.startsWith("iVBORw0KGgo")) return `data:image/png;base64,${image}`;
    if (image.startsWith("R0lGOD")) return `data:image/gif;base64,${image}`;
    if (image.startsWith("UklGR")) return `data:image/webp;base64,${image}`;
    if (image.length > 1000 && /^[A-Za-z0-9+/=\s]+$/.test(image)) return `data:image/jpeg;base64,${image}`;

    // 允許站內相對路徑，拒絕 javascript: 等其他協定
    return /^[a-z][a-z0-9+.-]*:/i.test(image) ? "" : image;
}

function renderPreview(preview, src, alt, emptyIcon, emptyText) {
    if (!src) {
        preview.innerHTML = `
            <div class="menu-preview-empty">
                <span class="menu-upload-icon">${emptyIcon}</span>
                <p>${emptyText}</p>
            </div>
        `;
        return;
    }
    preview.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="menu-preview-image">`;
}

function toPreviewSrc(fileOrUrl) {
    if (fileOrUrl instanceof File) return URL.createObjectURL(fileOrUrl);
    return getRestaurantImageSrc(fileOrUrl);
}

export function updateRestaurantImagePreview(fileOrUrl) {
    if (!restaurantImagePreview) return;
    renderPreview(restaurantImagePreview, toPreviewSrc(fileOrUrl), "餐廳圖片預覽", "🏪", "點擊上傳餐廳圖片");
}

export function updateMenuPreview(menuNumber, fileOrUrl) {
    const preview = document.getElementById(`menuPreview${menuNumber}`);
    if (!preview) return;
    renderPreview(preview, toPreviewSrc(fileOrUrl), `菜單 ${menuNumber}`, "📖", "點擊上傳菜單圖片");
}

export function clearMenuImage(menuNumber) {
    const input = document.getElementById(`restaurantMenu${menuNumber}`);
    if (!input) return;

    input.value = "";
    input.dataset.menuRemoved = "true";
    updateMenuPreview(menuNumber, "");
}

function bindImagePicker(input, preview, onFile) {
    input.hidden = true;
    preview.classList.add("is-clickable");
    preview.setAttribute("role", "button");
    preview.setAttribute("tabindex", "0");

    preview.addEventListener("click", () => input.click());
    preview.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            input.click();
        }
    });

    input.addEventListener("change", () => {
        const file = input.files?.[0] || null;
        if (!file) return;

        if (!file.type.startsWith("image/")) {
            showToast("請選擇圖片檔案", "error");
            input.value = "";
            return;
        }

        onFile(file);
    });
}

export function initializeRestaurantImageUpload() {
    if (!restaurantImageInput || !restaurantImagePreview) return;

    bindImagePicker(restaurantImageInput, restaurantImagePreview, file => {
        restaurantImageInput.dataset.imageRemoved = "false";
        updateRestaurantImagePreview(file);
    });

    document.getElementById("restaurantImageRemove")?.addEventListener("click", event => {
        event.stopPropagation();
        restaurantImageInput.value = "";
        restaurantImageInput.dataset.imageRemoved = "true";
        updateRestaurantImagePreview("");
    });
}

export function initializeMenuPreview() {
    [1, 2, 3].forEach(menuNumber => {
        const input = document.getElementById(`restaurantMenu${menuNumber}`);
        const preview = document.getElementById(`menuPreview${menuNumber}`);
        if (!input || !preview) {
            log(`找不到菜單欄位 ${menuNumber}`);
            return;
        }

        bindImagePicker(input, preview, file => {
            input.dataset.menuRemoved = "false";
            updateMenuPreview(menuNumber, file);
        });
    });

    document.querySelectorAll("[data-menu-remove]").forEach(button => {
        button.addEventListener("click", () => clearMenuImage(button.dataset.menuRemove));
    });
}
