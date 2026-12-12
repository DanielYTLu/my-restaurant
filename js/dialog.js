/* ==================================================
   App 內建對話框：取代瀏覽器原生 alert / confirm
   - 樣式與其他彈出視窗一致，支援深色模式
   - 回傳 Promise，可直接 await
================================================== */

let activeDialog = null;

export function showDialog({
    title = "提示",
    message = "",
    confirmText = "確定",
    cancelText = null,
    danger = false
} = {}) {
    // 同時只顯示一個對話框，前一個視為取消
    activeDialog?.close(false);

    return new Promise(resolve => {
        const previousFocus = document.activeElement;
        const overlay = document.createElement("div");
        overlay.className = "modal-overlay app-dialog show";
        overlay.setAttribute("role", cancelText ? "alertdialog" : "dialog");
        overlay.setAttribute("aria-modal", "true");

        const sheet = document.createElement("div");
        sheet.className = "display-settings-sheet app-dialog-sheet";

        const header = document.createElement("div");
        header.className = "modal-header";
        const heading = document.createElement("h2");
        heading.id = `appDialogTitle${Date.now()}`;
        heading.textContent = title;
        header.appendChild(heading);
        overlay.setAttribute("aria-labelledby", heading.id);

        const body = document.createElement("p");
        body.className = "app-dialog-message";
        body.textContent = message;

        const actions = document.createElement("div");
        actions.className = "group-form-actions app-dialog-actions";

        let cancelButton = null;
        if (cancelText) {
            cancelButton = document.createElement("button");
            cancelButton.type = "button";
            cancelButton.className = "group-form-cancel-button";
            cancelButton.textContent = cancelText;
            actions.appendChild(cancelButton);
        }

        const confirmButton = document.createElement("button");
        confirmButton.type = "button";
        confirmButton.className = `form-submit-button group-form-submit-button${danger ? " is-danger" : ""}`;
        confirmButton.textContent = confirmText;
        actions.appendChild(confirmButton);

        sheet.append(header, body, actions);
        overlay.appendChild(sheet);

        function close(result) {
            document.removeEventListener("keydown", onKeydown, true);
            overlay.remove();
            if (activeDialog?.overlay === overlay) activeDialog = null;
            if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
            resolve(result);
        }

        function onKeydown(event) {
            if (event.key === "Escape") {
                event.preventDefault();
                close(false);
            } else if (event.key === "Tab") {
                // 讓鍵盤焦點留在對話框內
                const focusables = [cancelButton, confirmButton].filter(Boolean);
                const index = focusables.indexOf(document.activeElement);
                event.preventDefault();
                const next = event.shiftKey ? index - 1 : index + 1;
                focusables[(next + focusables.length) % focusables.length].focus();
            }
        }

        confirmButton.addEventListener("click", () => close(true));
        cancelButton?.addEventListener("click", () => close(false));
        overlay.addEventListener("click", event => {
            if (event.target === overlay) close(false);
        });
        document.addEventListener("keydown", onKeydown, true);

        document.body.appendChild(overlay);
        activeDialog = { overlay, close };
        (danger && cancelButton ? cancelButton : confirmButton).focus();
    });
}

export function alertDialog(message, title = "提示") {
    return showDialog({ title, message });
}

export function confirmDialog(message, { title = "確認", confirmText = "確定", cancelText = "取消", danger = false } = {}) {
    return showDialog({ title, message, confirmText, cancelText, danger });
}
