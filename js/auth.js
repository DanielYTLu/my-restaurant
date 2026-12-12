/* ==================================================
   Authentication System
================================================== */

import { supabaseClient, isOfflineMode } from './supabase.js';
import { showToast, log } from './utils.js';
import { setCurrentUser, getCurrentUser } from './storage.js';
import { APP_BASE, AUTH_ROUTES } from './config.js';
import AppLoading from './loading.js';

let lastAnnouncedUserId;

// ---------- 路由（支援部署在子路徑） ----------

function getRoute() {
    const path = window.location.pathname;
    const route = path.startsWith(APP_BASE) ? path.slice(APP_BASE.length) : path.replace(/^\//, "");
    return route.replace(/\/$/, "").replace(/^index\.html$/, "");
}

export function navigate(route = "", { replace = false } = {}) {
    const url = `${APP_BASE}${route}`;
    replace ? history.replaceState({}, "", url) : history.pushState({}, "", url);
    handleRoute();
}

function redirectUrl() {
    return `${window.location.origin}${APP_BASE}`;
}

const VIEW_BY_ROUTE = {
    "login": { view: "loginView", title: "登入食光" },
    "register": { view: "registerView", title: "註冊食光帳號" },
    "forgot-password": { view: "forgotView", title: "重設密碼" },
    "resend-verification": { view: "resendView", title: "重新發送驗證信" },
    "reset-password": { view: "recoveryView", title: "設定新密碼" }
};

export function handleRoute() {
    let route = getRoute();
    const currentUser = getCurrentUser();
    const mustLogin = !currentUser && !isOfflineMode();
    const authRouteContainer = document.getElementById("authRouteContainer");
    const closeAuthModal = document.getElementById("closeAuthModal");
    const authModalTitle = document.getElementById("authModalTitle");

    if (!authRouteContainer) return;

    if (closeAuthModal) closeAuthModal.hidden = mustLogin;

    // 未登入只能停在登入相關頁面
    if (mustLogin && !AUTH_ROUTES.includes(route)) {
        route = "login";
        history.replaceState({}, "", `${APP_BASE}login`);
    }

    Object.values(VIEW_BY_ROUTE).forEach(({ view }) => {
        const element = document.getElementById(view);
        if (element) element.hidden = true;
    });

    const target = VIEW_BY_ROUTE[route];
    if (target) {
        document.getElementById(target.view).hidden = false;
        if (authModalTitle) authModalTitle.textContent = target.title;
        authRouteContainer.hidden = false;
        authRouteContainer.setAttribute("aria-hidden", "false");
        document.body.style.overflow = "hidden";
        return;
    }

    // 主畫面
    if (authRouteContainer.contains(document.activeElement)) {
        document.activeElement.blur();
        document.getElementById("authOpenButton")?.focus();
    }
    authRouteContainer.hidden = true;
    authRouteContainer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
}

// ---------- Session ----------

export async function initializeAuthSession() {
    try {
        const { data: { session }, error } = await supabaseClient.auth.getSession();
        setCurrentUser(error ? null : session?.user || null);
        if (error) console.error("❌ 取得 Auth Session 失敗：", error);
    } catch (err) {
        console.error("❌ 初始化 Auth Session 發生例外：", err);
        setCurrentUser(null);
    }
    lastAnnouncedUserId = getCurrentUser()?.id || null;
    updateAuthUI();
}

// 使用者真的換人時才通知 App 重新載入資料（避免同一次登入重複載入多次）
export function handleAuthUserChanged(user) {
    const newId = user?.id || null;
    setCurrentUser(user || null);
    updateAuthUI();

    if (newId === lastAnnouncedUserId) return;
    lastAnnouncedUserId = newId;
    log("Auth 使用者變更：", newId);
    window.dispatchEvent(new CustomEvent("authStateChanged", { detail: { user: getCurrentUser() } }));
}

export function setupAuthStateListener() {
    supabaseClient.auth.onAuthStateChange((event, session) => {
        const user = session?.user || null;
        log("Auth event:", event);

        if (event === "PASSWORD_RECOVERY") {
            handleAuthUserChanged(user);
            navigate("reset-password", { replace: true });
            return;
        }

        // 用 setTimeout 避免在 Supabase callback 內再呼叫 Supabase 造成鎖死
        setTimeout(() => {
            handleAuthUserChanged(user);
            if (!user) handleRoute();
        }, 0);
    });
}

// ---------- 帳號操作 ----------

export async function login(email, password) {
    const trimmedEmail = (email || "").trim();
    if (!trimmedEmail) return showToast("請輸入電子郵件", "error");
    if (!password) return showToast("請輸入密碼", "error");

    AppLoading.show("正在準備你的餐點...");
    try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({ email: trimmedEmail, password });

        if (error) {
            const msg = error.message || "";
            if (msg.includes("not confirmed")) {
                showToast("⚠️ 帳號尚未完成 Email 驗證，請先到信箱點擊驗證連結", "error");
            } else if (msg.includes("Invalid login credentials")) {
                showToast("電子郵件或密碼錯誤", "error");
            } else {
                showToast(msg || "登入失敗", "error");
            }
            return;
        }

        if (data?.user) {
            document.getElementById("loginPassword").value = "";
            showToast("✅ 登入成功", "success");
            handleAuthUserChanged(data.user);
            navigate("");
        }
    } catch (err) {
        console.error("登入發生例外：", err);
        showToast("登入發生錯誤，請稍後再試", "error");
    } finally {
        AppLoading.hide(300);
    }
}

function validateNickname(nickname) {
    const trimmed = (nickname || "").trim();
    if (!trimmed) return "請輸入暱稱";
    if (/\s/.test(trimmed)) return "暱稱不能包含空白";
    if ([...trimmed].length > 3) return "暱稱限制 1～3 個字";
    return null;
}

export async function signup(email, password, nickname) {
    const trimmedEmail = (email || "").trim();
    const nicknameError = validateNickname(nickname);
    if (!trimmedEmail) return showToast("請輸入電子郵件", "error");
    if (nicknameError) return showToast(nicknameError, "error");
    if (!password || password.length < 8) return showToast("密碼長度至少需要 8 個字元", "error");

    try {
        const { data, error } = await supabaseClient.auth.signUp({
            email: trimmedEmail,
            password,
            options: { data: { nickname: nickname.trim() }, emailRedirectTo: redirectUrl() }
        });

        if (error) {
            const msg = error.message || "";
            if (msg.includes("already registered")) showToast("此電子郵件已被註冊", "error");
            else if (msg.includes("valid email")) showToast("電子郵件格式不正確", "error");
            else showToast(msg || "註冊失敗，請稍後再試", "error");
            return false;
        }

        if (data?.user) {
            showToast("✅ 註冊成功！驗證信已寄出，請到信箱點擊連結後登入", "success");
            document.getElementById("loginEmail").value = trimmedEmail;
            document.getElementById("registerForm")?.reset();
            navigate("login", { replace: true });
            return true;
        }
    } catch (err) {
        console.error("註冊發生例外：", err);
        showToast("註冊發生錯誤，請稍後再試", "error");
    }
    return false;
}

export async function logout() {
    AppLoading.show("正在收拾餐具...");
    try {
        const { error } = await supabaseClient.auth.signOut();
        if (error) {
            console.error("❌ 登出失敗：", error);
            showToast("登出失敗，請稍後再試", "error");
            return false;
        }
        showToast("已成功登出", "success");
        handleAuthUserChanged(null);
        navigate("login", { replace: true });
        return true;
    } catch (err) {
        console.error("❌ 登出發生例外：", err);
        showToast("登出發生錯誤，請稍後再試", "error");
        return false;
    } finally {
        AppLoading.hide(300);
    }
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function forgotPassword(email) {
    const trimmedEmail = (email || "").trim();
    if (!isValidEmail(trimmedEmail)) {
        showToast("請輸入有效的電子郵件", "error");
        return false;
    }

    const { error } = await supabaseClient.auth.resetPasswordForEmail(trimmedEmail, { redirectTo: redirectUrl() });
    if (error) {
        console.error("❌ 寄送重設密碼信失敗：", error);
        showToast("寄送失敗，請稍後再試", "error");
        return false;
    }
    showToast("✅ 如果這個信箱有註冊，重設密碼信已寄出", "success");
    return true;
}

export async function resendVerificationEmail(email) {
    const trimmedEmail = (email || "").trim();
    if (!isValidEmail(trimmedEmail)) {
        showToast("請輸入有效的電子郵件", "error");
        return false;
    }

    const { error } = await supabaseClient.auth.resend({
        type: "signup",
        email: trimmedEmail,
        options: { emailRedirectTo: redirectUrl() }
    });
    if (error) {
        console.error("❌ 重新發送驗證信失敗：", error);
        showToast(error.message || "發送失敗，請稍後再試", "error");
        return false;
    }
    showToast("✅ 驗證信已重新發送，請檢查信箱", "success");
    return true;
}

export async function updateUserProfile(nickname) {
    const nicknameError = validateNickname(nickname);
    if (nicknameError) {
        showToast(nicknameError, "error");
        return false;
    }

    const { data, error } = await supabaseClient.auth.updateUser({ data: { nickname: nickname.trim() } });
    if (error) {
        console.error("❌ 更新個人資料失敗：", error);
        showToast(error.message || "更新個人資料失敗，請稍後再試", "error");
        return false;
    }

    if (data?.user) setCurrentUser(data.user);
    updateAuthUI();
    showToast("✅ 個人資料更新成功", "success");
    return true;
}

// ---------- UI ----------

export function updateAuthUI() {
    const currentUser = getCurrentUser();
    const authButtonLabel = document.getElementById("authButtonLabel");
    const authAccountTitle = document.getElementById("authAccountTitle");
    const authOpenButton = document.getElementById("authOpenButton");
    const addGroupButton = document.getElementById("addGroupButton");
    const openJoinGroupButton = document.getElementById("openJoinGroupButton");

    if (currentUser) {
        const metaNickname = currentUser.user_metadata?.nickname;
        const nickname = typeof metaNickname === "string" && metaNickname.trim()
            ? [...metaNickname.trim()].slice(0, 3).join("")
            : "使用者";

        if (authButtonLabel) authButtonLabel.textContent = nickname;
        if (authAccountTitle) authAccountTitle.textContent = `👤 ${nickname}`;
        if (authOpenButton) authOpenButton.title = `已登入 (${nickname}) - 點擊管理帳號`;
    } else {
        if (authButtonLabel) authButtonLabel.textContent = "登入";
        if (authAccountTitle) authAccountTitle.textContent = "👤 使用者";
        if (authOpenButton) authOpenButton.title = "使用者登入";
        closeAuthAccountMenu();
    }

    if (addGroupButton) addGroupButton.hidden = !currentUser;
    if (openJoinGroupButton) openJoinGroupButton.hidden = !currentUser;
}

export function closeAuthAccountMenu() {
    const authAccountMenu = document.getElementById("authAccountMenu");
    const authOpenButton = document.getElementById("authOpenButton");

    if (authAccountMenu && !authAccountMenu.hidden) {
        authAccountMenu.hidden = true;
        authAccountMenu.setAttribute("aria-hidden", "true");
        authOpenButton?.setAttribute("aria-expanded", "false");
    }
}

function bindSubmit(formId, buttonId, handler) {
    const form = document.getElementById(formId);
    const button = buttonId ? document.getElementById(buttonId) : form?.querySelector('[type="submit"]');
    form?.addEventListener("submit", async event => {
        event.preventDefault();
        if (button) button.disabled = true;
        try {
            await handler();
        } catch (error) {
            console.error(error);
            showToast("發生錯誤，請稍後再試", "error");
        } finally {
            if (button) button.disabled = false;
        }
    });
}

export function initializeAuthSystem() {
    const authOpenButton = document.getElementById("authOpenButton");
    const authAccountMenu = document.getElementById("authAccountMenu");

    authOpenButton?.addEventListener("click", event => {
        event.stopPropagation();
        if (!getCurrentUser()) {
            navigate("login");
            return;
        }
        const willOpen = authAccountMenu.hidden;
        authAccountMenu.hidden = !willOpen;
        authAccountMenu.setAttribute("aria-hidden", String(!willOpen));
        authOpenButton.setAttribute("aria-expanded", String(willOpen));
    });

    document.addEventListener("click", event => {
        if (authAccountMenu && !authAccountMenu.hidden &&
            !authAccountMenu.contains(event.target) && !authOpenButton.contains(event.target)) {
            closeAuthAccountMenu();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") closeAuthAccountMenu();
    });

    // 個人資料
    const profileModal = document.getElementById("profileModal");
    const profileForm = document.getElementById("profileForm");
    const profileNickname = document.getElementById("profileNickname");
    const closeProfile = () => {
        profileModal?.classList.remove("show");
        profileForm?.reset();
    };

    document.getElementById("authProfileButton")?.addEventListener("click", event => {
        event.stopPropagation();
        closeAuthAccountMenu();
        const user = getCurrentUser();
        if (!user) return;
        document.getElementById("profileEmail").value = user.email || "";
        profileNickname.value = user.user_metadata?.nickname || "";
        profileModal.classList.add("show");
        profileNickname.focus();
    });
    document.getElementById("closeProfileModal")?.addEventListener("click", closeProfile);
    document.getElementById("cancelProfileButton")?.addEventListener("click", closeProfile);
    profileModal?.addEventListener("click", event => {
        if (event.target === profileModal) closeProfile();
    });
    bindSubmit("profileForm", "submitProfileButton", async () => {
        if (await updateUserProfile(profileNickname.value)) closeProfile();
    });

    document.getElementById("authLogoutButton")?.addEventListener("click", async () => {
        closeAuthAccountMenu();
        await logout();
    });

    document.getElementById("closeAuthModal")?.addEventListener("click", () => {
        if (!getCurrentUser() && !isOfflineMode()) return;
        navigate("");
    });

    window.addEventListener("popstate", handleRoute);

    // 各登入頁面之間切換（同時更新網址，重新整理也會停在同一頁）
    const links = {
        switchToRegisterButton: "register",
        switchToLoginButton: "login",
        switchToForgotButton: "forgot-password",
        switchToResendButton: "resend-verification",
        backToLoginButton: "login",
        backToLoginFromResendButton: "login"
    };
    Object.entries(links).forEach(([buttonId, route]) => {
        document.getElementById(buttonId)?.addEventListener("click", () => navigate(route));
    });

    bindSubmit("loginForm", null, () =>
        login(document.getElementById("loginEmail").value, document.getElementById("loginPassword").value)
    );

    bindSubmit("registerForm", "registerSubmitButton", async () => {
        const password = document.getElementById("registerPassword").value;
        if (password !== document.getElementById("registerConfirmPassword").value) {
            showToast("兩次輸入的密碼不一致", "error");
            return;
        }
        await signup(
            document.getElementById("registerEmail").value,
            password,
            document.getElementById("registerNickname").value
        );
    });

    bindSubmit("forgotForm", "forgotSubmitButton", async () => {
        const input = document.getElementById("forgotEmail");
        if (await forgotPassword(input.value)) input.value = "";
    });

    bindSubmit("resendForm", "resendSubmitButton", async () => {
        const input = document.getElementById("resendEmail");
        if (await resendVerificationEmail(input.value)) input.value = "";
    });

    bindSubmit("recoveryForm", "recoverySubmitButton", async () => {
        const newPassword = document.getElementById("recoveryNewPassword").value;
        const confirmPassword = document.getElementById("recoveryConfirmPassword").value;

        if (newPassword.length < 8) return showToast("密碼長度至少需要 8 個字元", "error");
        if (newPassword !== confirmPassword) return showToast("兩次輸入的密碼不一致", "error");

        const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
        if (error) {
            console.error("❌ 更新密碼失敗：", error);
            showToast(error.message || "更新密碼失敗，請稍後再試", "error");
            return;
        }

        showToast("✅ 密碼更新成功", "success");
        document.getElementById("recoveryForm").reset();
        navigate("");
    });
}
