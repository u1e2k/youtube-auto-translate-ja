// ==UserScript==
// @name         YouTube 自動翻訳・日本語字幕を自動で選ぶ
// @namespace    https://github.com/u1e2k/youtube-auto-translate-ja
// @version      1.0.0
// @description  YouTube動画で字幕が自動翻訳の日本語以外になっているとき自動で選び直す。日本語で喋っている動画では字幕をオフにする
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// デバッグ表示はAlt+Dで切り替え可能。
(() => {
  'use strict';

  const TARGET_LANG = 'ja';
  let DEBUG = localStorage.getItem('ytAutoJaDebug') === '1';
  let applying = false;
  let lastVideoId = '';
  let userOverrideVideoId = '';

  const currentVideoId = () => new URLSearchParams(location.search).get('v') || '';

  function debugBox() {
    let box = document.getElementById('yt-auto-ja-debug');
    if (!box) {
      box = document.createElement('div');
      box.id = 'yt-auto-ja-debug';
      box.style.cssText =
        'position:fixed;left:8px;bottom:8px;z-index:99999;background:rgba(0,0,0,.85);color:#fff;font:12px monospace;padding:8px;border-radius:6px;max-width:440px;white-space:pre-wrap;';
      document.body.appendChild(box);
    }
    return box;
  }

  function logDebug(lines) {
    if (!DEBUG) return;
    debugBox().textContent = lines.join('\n');
  }

  function ccButton() {
    return document.querySelector('.ytp-subtitles-button');
  }

  function setCaptionsOn(on) {
    const btn = ccButton();
    if (!btn) return 'no-button';
    const pressed = btn.getAttribute('aria-pressed') === 'true';
    if (pressed !== on) {
      btn.click();
      return 'clicked';
    }
    return 'already';
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function openSettingsMenu() {
    const btn = document.querySelector('.ytp-settings-button');
    if (!btn) return false;
    if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
    return true;
  }

  function closeSettingsMenu() {
    const btn = document.querySelector('.ytp-settings-button');
    if (btn && btn.getAttribute('aria-expanded') === 'true') btn.click();
  }

  function menuItems() {
    return Array.from(document.querySelectorAll('.ytp-menuitem'));
  }

  function findMenuItem(predicate) {
    return menuItems().find((el) => predicate((el.textContent || '').trim(), el));
  }

  // 設定メニューを開き、字幕の現在の選択を読む。
  // 戻り値: { label, isJapanese, hasAutoTranslate } または null
  async function readSubtitleMenu() {
    if (!openSettingsMenu()) return null;
    await wait(400);
    const subtitleItem = findMenuItem((label) =>
      label.startsWith('字幕') || label.startsWith('Subtitles')
    );
    if (!subtitleItem) {
      closeSettingsMenu();
      return null;
    }
    const currentLabel = (subtitleItem.textContent || '').trim();
    subtitleItem.click();
    await wait(400);
    const labels = menuItems().map((el) => (el.textContent || '').trim());
    return { currentLabel, labels };
  }

  function isJapaneseLabel(label) {
    return label.includes('日本語');
  }

  async function applyJapanese() {
    if (applying) return;
    const vid = currentVideoId();
    if (!vid) {
      logDebug(['not a watch page']);
      return;
    }
    if (userOverrideVideoId === vid) {
      logDebug(['user override, skipping']);
      return;
    }

    applying = true;
    try {
      const menu = await readSubtitleMenu();
      if (!menu) {
        logDebug(['video: ' + vid, 'no subtitle menu']);
        return;
      }
      const lines = [
        'video: ' + vid,
        'current: ' + menu.currentLabel,
        'options: ' + menu.labels.join(' / '),
      ];

      // 自動生成字幕が日本語の場合は、日本語で喋っている動画としてオフにする。
      // 他の言語の字幕が付いていても、自動生成の言語で判定する。
      const trackLabels = menu.labels.filter(
        (l) => l !== 'オフ' && l !== 'Off' && !l.startsWith('自動翻訳') && !l.startsWith('Auto-translate') && !l.includes('>>')
      );
      const autoLabel = trackLabels.find((l) => l.includes('自動生成') || l.includes('auto-generated'));
      // 自動生成が日本語なら日本語動画。自動生成が無い場合は判定できないためオフにしない。
      const isJapanese = autoLabel ? isJapaneseLabel(autoLabel) : false;
      if (isJapanese) {
        closeSettingsMenu();
        const r = setCaptionsOn(false);
        logDebug([...lines, 'japanese video -> captions off: ' + r]);
        return;
      }

      // 手動の日本語字幕がある場合は、自動翻訳よりそちらを選ぶ。
      const manualJapanese = trackLabels.find(
        (l) => isJapaneseLabel(l) && !l.includes('自動生成') && !l.includes('auto-generated')
      );
      if (manualJapanese) {
        if (menu.currentLabel.includes(manualJapanese)) {
          closeSettingsMenu();
          const r = setCaptionsOn(true);
          logDebug([...lines, 'manual japanese already selected, captions on: ' + r]);
          return;
        }
        const item = findMenuItem((label) => label === manualJapanese);
        if (item) {
          item.click();
          await wait(300);
          closeSettingsMenu();
          const r = setCaptionsOn(true);
          logDebug([...lines, 'selected manual japanese, captions on: ' + r]);
          return;
        }
      }

      // 既に自動翻訳の日本語が選ばれている場合は何もしない。
      if (menu.currentLabel.includes('日本語') && menu.currentLabel.includes('自動翻訳')) {
        closeSettingsMenu();
        logDebug([...lines, 'already auto-translate ja']);
        return;
      }

      // 字幕がオフのときは自動翻訳の項目が出ないため、先に元の字幕を選ぶ。
      if (menu.currentLabel.includes('オフ') || menu.currentLabel.toLowerCase().includes('off')) {
        const baseItem = findMenuItem((label) =>
          label !== 'オフ' && label !== 'Off' &&
          !label.startsWith('自動翻訳') && !label.startsWith('Auto-translate')
        );
        if (baseItem) {
          baseItem.click();
          await wait(500);
          // メニューが閉じた場合は開き直して字幕の項目まで進む
          const reopened = await readSubtitleMenu();
          if (reopened) {
            lines.push('after enabling: ' + reopened.currentLabel);
            lines.push('options2: ' + reopened.labels.join(' / '));
          }
        }
      }

      // 自動翻訳 → 日本語 を選ぶ。
      const autoItem = findMenuItem((label) =>
        label.startsWith('自動翻訳') || label.startsWith('Auto-translate')
      );
      if (!autoItem) {
        closeSettingsMenu();
        logDebug([...lines, 'no auto-translate item']);
        return;
      }
      autoItem.click();
      await wait(400);
      const jaItem = findMenuItem((label) => label === '日本語' || label === 'Japanese');
      if (!jaItem) {
        closeSettingsMenu();
        logDebug([...lines, 'no japanese item']);
        return;
      }
      jaItem.click();
      await wait(300);
      closeSettingsMenu();
      const r = setCaptionsOn(true);
      logDebug([...lines, 'selected auto-translate ja, captions on: ' + r]);
    } finally {
      setTimeout(() => { applying = false; }, 1500);
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'd' || e.key === 'D')) {
      DEBUG = !DEBUG;
      localStorage.setItem('ytAutoJaDebug', DEBUG ? '1' : '0');
      const box = document.getElementById('yt-auto-ja-debug');
      if (!DEBUG && box) box.remove();
      if (DEBUG) applyJapanese();
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (applying) return;
    if (e.target.closest && e.target.closest('.ytp-subtitles-button')) {
      userOverrideVideoId = currentVideoId();
    }
  }, true);

  function tick() {
    const vid = currentVideoId();
    if (vid !== lastVideoId) {
      lastVideoId = vid;
      setTimeout(applyJapanese, 1500);
      setTimeout(applyJapanese, 5000);
    }
  }

  setInterval(tick, 2000);
  tick();
  if (DEBUG) logDebug(['yt-auto-ja loaded']);
})();
