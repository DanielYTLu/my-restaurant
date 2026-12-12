/* ==================================================
   App 入口：只負責啟動流程與模組之間的事件串接
   各功能請看：
   - restaurant.js / group.js      資料層（含離線同步佇列）
   - view.js / ui.js               清單渲染、顯示設定
   - restaurantForm.js             新增 / 編輯表單
   - restaurantDetail.js           詳細資訊
   - groupUI.js                    群組介面
================================================== */

import AppLoading from './loading.js';
import { getCurrentUser } from './storage.js';
import { initializeAuthSession, setupAuthStateListener, initializeAuthSystem, handleRoute } from './auth.js';
import { setSupabaseConnected, isSupabaseConnected, setOfflineMode, probeSupabase } from './supabase.js';
import {
    loadRestaurantsLocal,
    loadRestaurantsFromSupabase,
    getRestaurants,
    flushSyncQueue,
    getPendingSyncCount
} from './restaurant.js';
import { loadGroupsLocal, loadGroupsFromSupabase } from './group.js';
import {
    reloadDisplaySettings,
    initializeDisplaySettings,
    cleanDisplayOrder,
    remapOrderId,
    updateGroupSwitchButton,
    finishAppStartup,
    showSkeletonLoading
} from './ui.js';
import { initializeView, renderCategoryScroll, renderCurrentView } from './view.js';
import { initializeSearch } from './search.js';
import { initializeTheme } from './theme.js';
import { initializeAnnouncements } from './announcements.js';
import { openMenuViewer } from './menu.js';
import { initializeRandomPicker } from './randomPicker.js';
import { initializeRestaurantForm, handleShareTarget } from './restaurantForm.js';
import { showRestaurantDetail } from './restaurantDetail.js';
import { initializeGroupManagement } from './groupUI.js';
import { initTutorial } from './tutorial.js';
import { showToast, log } from './utils.js';

function refreshScreen() {
    cleanDisplayOrder(getRestaurants());
    updateGroupSwitchButton();
    renderCategoryScroll();
    renderCurrentView();
}

// 載入目前使用者的群組與餐廳：先顯示本機快取，再用雲端資料更新
async function loadUserData({ cloud }) {
    loadGroupsLocal();
    await loadRestaurantsLocal();
    await reloadDisplaySettings({ fromCloud: false });
    refreshScreen();

    if (!cloud) return false;

    // 先把離線期間的變更送上去，再抓最新資料，避免被舊資料覆蓋
    await flushSyncQueue({ onIdRemap: remapOrderId });

    const [groupsOk, restaurantsOk] = await Promise.all([loadGroupsFromSupabase(), loadRestaurantsFromSupabase()]);
    const ok = groupsOk && restaurantsOk;
    if (!ok) console.warn("⚠️ 部分雲端資料載入失敗，改用本機資料");

    await reloadDisplaySettings({ fromCloud: Boolean(getCurrentUser()) });
    refreshScreen();
    return ok;
}

function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./service-worker.js").catch(error => {
            console.warn("Service Worker 註冊失敗：", error);
        });
    });
}

function setupConnectivityHandling() {
    window.addEventListener("online", async () => {
        const reachable = await probeSupabase();
        setSupabaseConnected(reachable);
        if (!reachable || !getCurrentUser()) return;

        const synced = await flushSyncQueue({ onIdRemap: remapOrderId });
        if (synced > 0) {
            await loadRestaurantsFromSupabase();
            renderCurrentView();
        }
    });

    window.addEventListener("offline", () => {
        setSupabaseConnected(false);
        showToast("📴 已離線，變更會先存在這台裝置", "info");
    });
}

function setupAppEvents() {
    window.addEventListener("openMenuViewer", event => openMenuViewer(event.detail.restaurant));
    window.addEventListener("showRestaurantDetail", event => showRestaurantDetail(event.detail.restaurant));

    window.addEventListener("groupSwitched", () => {
        updateGroupSwitchButton();
        renderCurrentView();
    });

    // 加入共享群組後需要抓新群組的餐廳
    window.addEventListener("dataReloadRequested", async () => {
        if (await loadRestaurantsFromSupabase()) renderCurrentView();
    });

    // 只有「真的換了使用者」才會收到（auth.js 已過濾重複事件）
    window.addEventListener("authStateChanged", async () => {
        if (getCurrentUser()) setOfflineMode(false);
        showSkeletonLoading();
        AppLoading.show("正在同步雲端資料...");
        try {
            const reachable = await probeSupabase();
            setSupabaseConnected(reachable);
            await loadUserData({ cloud: reachable });
        } catch (error) {
            console.error("❌ 同步資料失敗：", error);
        } finally {
            AppLoading.hide(300);
        }
    });
}

async function initialize() {
    log("🍽️ 食光啟動");

    initializeTheme();
    const cloudReachable = await probeSupabase();
    setSupabaseConnected(cloudReachable);

    await initializeAuthSession();

    // 雲端連不上又沒有登入過：進入離線模式，資料只存在這台裝置
    if (!cloudReachable && !getCurrentUser()) {
        setOfflineMode(true);
    }

    initializeView();
    initializeDisplaySettings();
    initializeAuthSystem();
    initializeGroupManagement();
    initializeRestaurantForm();
    initializeSearch();
    initializeRandomPicker();
    setupAppEvents();
    setupConnectivityHandling();

    try {
        initializeAnnouncements();
    } catch (err) {
        console.error("❌ 公告系統初始化錯誤：", err);
    }

    AppLoading.show("正在尋找美食清單...");
    try {
        await loadUserData({ cloud: cloudReachable });
    } catch (error) {
        console.error("❌ 資料載入失敗：", error);
    } finally {
        AppLoading.hide(300);
        finishAppStartup();
    }

    setupAuthStateListener();
    registerServiceWorker();

    if (!getCurrentUser()) {
        handleRoute();
        if (!isSupabaseConnected()) {
            showToast("⚠️ 無法連線雲端，目前為離線模式，資料只會存在這台裝置", "info");
        }
        return;
    }

    handleRoute();
    const pending = await getPendingSyncCount();
    if (pending > 0) {
        showToast(`⏳ 還有 ${pending} 筆離線變更等待同步`, "info");
    }

    initTutorial();
    // 從 Google Maps 分享過來的連結
    await handleShareTarget();
}

initialize();
