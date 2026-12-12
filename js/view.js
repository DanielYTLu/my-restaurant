/* ==================================================
   目前畫面：分類列 + 搜尋關鍵字 → 餐廳清單
================================================== */

import { ALL_CATEGORIES } from './config.js';
import { escapeHtml } from './utils.js';
import { getRestaurants } from './restaurant.js';
import { getGroupFilteredRestaurants } from './group.js';
import { renderRestaurants, getDisplaySettings, getOrderedRestaurants } from './ui.js';

const ICON_MAP = Object.fromEntries(ALL_CATEGORIES.map(cat => [cat.name, cat.icon]));

function getActiveCategory() {
    return document.querySelector(".category.active")?.dataset.category || "全部";
}

function getKeyword() {
    return (document.getElementById("searchInput")?.value || "").trim().toLowerCase();
}

function filterByCategoryAndKeyword(restaurants) {
    const category = getActiveCategory();
    const keyword = getKeyword();
    let result = restaurants;

    if (category === "收藏") {
        result = result.filter(r => r.favorite === true);
    } else if (category !== "全部") {
        result = result.filter(r => r.category === category);
    }

    if (keyword) {
        result = result.filter(r =>
            [r.name, r.category, r.address, r.description, r.phone]
                .some(value => String(value || "").toLowerCase().includes(keyword))
        );
    }

    return result;
}

export function renderCurrentView() {
    renderRestaurants(filterByCategoryAndKeyword(getRestaurants()));
}

// 畫面上目前看得到的餐廳（依群組、分類、搜尋、排序）
export function getVisibleRestaurants() {
    return getOrderedRestaurants(getGroupFilteredRestaurants(filterByCategoryAndKeyword(getRestaurants())));
}

export function renderCategoryScroll() {
    const categoryScroll = document.getElementById("categoryScroll");
    if (!categoryScroll) return;

    const active = getActiveCategory();
    const visibleCats = getDisplaySettings().visibleCategories || [];
    const buttons = [
        { name: "全部", icon: "🍽️" },
        { name: "收藏", icon: "❤️" },
        ...visibleCats.map(name => ({ name, icon: ICON_MAP[name] || "🏷️" }))
    ];
    // 目前選的分類被隱藏時回到「全部」
    const activeName = buttons.some(b => b.name === active) ? active : "全部";

    categoryScroll.innerHTML = buttons.map(({ name, icon }) => `
        <button class="category ${name === activeName ? "active" : ""}" data-category="${escapeHtml(name)}" type="button" aria-pressed="${name === activeName}">
            <span class="category-icon" aria-hidden="true">${icon}</span>
            <span>${escapeHtml(name)}</span>
        </button>
    `).join("");
}

export function initializeView() {
    // 事件委派：分類按鈕重繪後不需要重新綁定
    document.getElementById("categoryScroll")?.addEventListener("click", event => {
        const button = event.target.closest(".category");
        if (!button) return;
        document.querySelectorAll(".category").forEach(b => {
            b.classList.toggle("active", b === button);
            b.setAttribute("aria-pressed", String(b === button));
        });
        renderCurrentView();
    });

    window.addEventListener("viewRefreshRequested", renderCurrentView);
    window.addEventListener("categoriesChanged", () => {
        renderCategoryScroll();
        renderCurrentView();
    });

    renderCategoryScroll();
}
