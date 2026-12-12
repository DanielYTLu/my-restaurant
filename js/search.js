/* ==================================================
   搜尋（文字 + 語音）
================================================== */

import { renderCurrentView } from './view.js';
import { debounce } from './utils.js';

const searchInput = document.getElementById("searchInput");
const clearSearchButton = document.getElementById("clearSearchButton");
const voiceSearchButton = document.getElementById("voiceSearchButton");
const voiceSearchStatus = document.getElementById("voiceSearchStatus");
const voiceSearchStatusText = document.getElementById("voiceSearchStatusText");

const DEFAULT_PLACEHOLDER = "搜尋餐廳、分類或地點...";

function performRestaurantSearch() {
    renderCurrentView();
    clearSearchButton.hidden = searchInput.value.trim().length === 0;
}

function showVoiceStatus(text, hideAfter = 0) {
    voiceSearchStatus.hidden = false;
    voiceSearchStatusText.textContent = text;
    if (hideAfter) {
        setTimeout(() => {
            voiceSearchStatus.hidden = true;
            searchInput.placeholder = DEFAULT_PLACEHOLDER;
        }, hideAfter);
    }
}

export function initializeSearch() {
    if (!searchInput) return;

    searchInput.addEventListener("input", debounce(performRestaurantSearch, 150));

    clearSearchButton.addEventListener("click", () => {
        searchInput.value = "";
        clearSearchButton.hidden = true;
        renderCurrentView();
        searchInput.focus();
    });

    initializeVoiceSearch();
}

function initializeVoiceSearch() {
    voiceSearchStatus.hidden = true;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
        voiceSearchButton.addEventListener("click", () => showVoiceStatus("目前的瀏覽器不支援語音搜尋", 2500));
        return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "zh-TW";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let isListening = false;

    voiceSearchButton.addEventListener("click", () => {
        if (isListening) {
            recognition.stop();
            return;
        }
        try {
            recognition.start();
        } catch (error) {
            console.warn("語音辨識啟動失敗：", error);
        }
    });

    recognition.addEventListener("start", () => {
        isListening = true;
        voiceSearchButton.classList.add("listening");
        voiceSearchButton.setAttribute("aria-label", "停止語音搜尋");
        showVoiceStatus("正在聆聽…");
        searchInput.placeholder = "請說出餐廳名稱、分類或地點…";
    });

    recognition.addEventListener("result", event => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
        }
        transcript = transcript.trim();
        if (!transcript) return;

        searchInput.value = transcript;
        performRestaurantSearch();
    });

    recognition.addEventListener("end", () => {
        isListening = false;
        voiceSearchButton.classList.remove("listening");
        voiceSearchButton.setAttribute("aria-label", "語音搜尋");
        if (voiceSearchStatusText.textContent === "正在聆聽…") voiceSearchStatus.hidden = true;
        searchInput.placeholder = DEFAULT_PLACEHOLDER;
    });

    const ERROR_MESSAGES = {
        "not-allowed": "請允許麥克風權限",
        "no-speech": "沒有聽到聲音，請再試一次",
        "audio-capture": "無法使用麥克風",
        "network": "語音辨識需要網路連線"
    };

    recognition.addEventListener("error", event => {
        console.warn("語音辨識錯誤：", event.error);
        isListening = false;
        voiceSearchButton.classList.remove("listening");
        showVoiceStatus(ERROR_MESSAGES[event.error] || "語音辨識失敗，請再試一次", 2200);
    });
}
