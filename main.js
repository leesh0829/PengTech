const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { URL, pathToFileURL } = require('url');
const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, screen, shell } = require('electron');
const WebSocket = require('ws');
const { BrowserObjectStore } = require('./browser-objects/model.cjs');
const { BrowserObjectController } = require('./browser-objects/controller.cjs');
const { startViewer } = require('./browser-objects/startup.cjs');

const DEFAULT_URL = 'https://reactive.fugi.tech/custom/i4t320jcxhuz';
const MIN_WIDTH = 180;
const MIN_HEIGHT = 180;
const DASHBOARD_URL = 'https://reactive.fugi.tech/';
const RPC_PORTS = [6463, 6464, 6465, 6466, 6467, 6468, 6469, 6470, 6471, 6472];
const REACTIVE_ORIGIN = 'https://reactive.fugi.tech';

let mainWindow = null;
let dashboardWindow = null;
let discordProxy = null;
let sessionConfigured = false;
let tray = null;
let statePath = '';
let browserObjects = null;
let reactiveInitialized = false;
let state = {
  url: DEFAULT_URL,
  editMode: false,
  clickThrough: true,
  alwaysOnTop: true,
  diagnostics: {
    checkedAt: null,
    isWsl: false,
    rpcPortsOpen: []
  },
  bounds: {
    width: 420,
    height: 420,
    x: 120,
    y: 120
  }
};

app.commandLine.appendSwitch(
  'disable-features',
  'BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'
);

function clampBounds(bounds) {
  const width = Math.max(MIN_WIDTH, Math.round(bounds.width));
  const height = Math.max(MIN_HEIGHT, Math.round(bounds.height));

  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width,
    height
  };
}

function loadState() {
  try {
    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    state = {
      ...state,
      ...loaded,
      bounds: clampBounds({
        ...state.bounds,
        ...(loaded.bounds || {})
      })
    };
  } catch (_error) {
    saveState();
  }
}

function saveState() {
  if (!statePath) {
    return;
  }

  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function syncBoundsFromWindow(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  state.bounds = clampBounds(window.getBounds());
  saveState();
}

function shouldClickThrough(window) {
  return Boolean(
    window &&
    !window.isDestroyed() &&
    window === mainWindow &&
    state.clickThrough &&
    !state.editMode
  );
}

function applyClickThrough(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  const enabled = shouldClickThrough(window);
  window.setIgnoreMouseEvents(enabled, { forward: enabled });
}

function createTrayIcon() {
  return nativeImage.createFromPath(app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico')).resize({ width: 24, height: 24 });
}

function broadcastState() {
  refreshTrayMenu();

  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send('app:state-changed', state);
}

function buildControlMenuTemplate(window) {
  const targetWindow = window && !window.isDestroyed() ? window : mainWindow;
  const isMainWindow = Boolean(targetWindow && targetWindow === mainWindow);

  return [
    ...(browserObjects ? browserObjects.managementTemplate() : [{ label: '브라우저 오브젝트 설정 확인 필요', enabled: false }]),
    { type: 'separator' },
    { label: '업데이트 확인…', click: () => { void updateController?.check(true); } },
    {
      label: '링크 변경...',
      click: () => {
        if (!targetWindow || targetWindow.isDestroyed()) {
          return;
        }

        void promptForUrl(targetWindow).catch((error) => {
          dialog.showErrorBox('링크 변경 실패', error.message);
        });
      }
    },
    {
      label: '현재 화면 설정/이미지 내보내기...',
      click: () => {
        if (!targetWindow || targetWindow.isDestroyed()) {
          return;
        }

        void exportCurrentView(targetWindow).catch((error) => {
          dialog.showErrorBox('내보내기 실패', error.message);
        });
      }
    },
    {
      label: '백업 불러오기/적용...',
      click: () => {
        if (!targetWindow || targetWindow.isDestroyed()) {
          return;
        }

        void importBackup(targetWindow).catch((error) => {
          dialog.showErrorBox('백업 적용 실패', error.message);
        });
      }
    },
    { type: 'separator' },
    {
      label: '권한/로그인 창 열기',
      click: () => {
        openDashboardWindow();
      }
    },
    {
      label: 'Discord 연결 다시 확인',
      click: async () => {
        try {
          await refreshDiagnostics();

          if (targetWindow && !targetWindow.isDestroyed()) {
            targetWindow.webContents.reloadIgnoringCache();
          }
        } catch (error) {
          dialog.showErrorBox('Discord 연결 확인 실패', error.message);
        }
      }
    },
    { type: 'separator' },
    {
      label: '크기/위치 조정 활성화',
      type: 'checkbox',
      checked: state.editMode,
      enabled: isMainWindow,
      click: (item) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return;
        }

        setEditMode(mainWindow, item.checked);
      }
    },
    {
      label: 'Click Through',
      type: 'checkbox',
      checked: state.clickThrough,
      enabled: isMainWindow,
      click: (item) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return;
        }

        setClickThrough(mainWindow, item.checked);
      }
    },
    {
      label: '항상 위 유지',
      type: 'checkbox',
      checked: state.alwaysOnTop,
      enabled: isMainWindow,
      click: (item) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return;
        }

        setAlwaysOnTop(mainWindow, item.checked);
      }
    },
    {
      label: '창 크기 초기화',
      enabled: isMainWindow,
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return;
        }

        mainWindow.setBounds(clampBounds({ x: 120, y: 120, width: 420, height: 420 }));
        syncBoundsFromWindow(mainWindow);
      }
    },
    { type: 'separator' },
    {
      label: '새로고침',
      click: () => {
        if (!targetWindow || targetWindow.isDestroyed()) {
          return;
        }

        targetWindow.webContents.reloadIgnoringCache();
      }
    },
    {
      label: '외부 브라우저에서 열기',
      enabled: Boolean(isMainWindow && state.url),
      click: () => {
        if (state.url) {
          shell.openExternal(state.url);
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Discord 오브젝트 보기',
      click: () => { showMainWindow(); }
    },
    {
      label: '종료',
      click: () => {
        app.quit();
      }
    }
  ];
}

function buildControlMenu(window) {
  return Menu.buildFromTemplate(buildControlMenuTemplate(window));
}

function refreshTrayMenu() {
  if (!tray) {
    return;
  }

  tray.setContextMenu(buildControlMenu(mainWindow));
}

function escapeTemplateLiteral(value) {
  return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeFileName(value) {
  return String(value || 'item')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'item';
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, '\'')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function stripTags(value) {
  return decodeHtmlEntities(String(value || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function extractInputValue(html, id) {
  const match = String(html || '').match(new RegExp(`<input[^>]*id="${escapeRegExp(id)}"[^>]*value="([^"]*)"`, 'i'));
  return match ? decodeHtmlEntities(match[1]) : null;
}

function extractCheckboxState(html, id) {
  const match = String(html || '').match(new RegExp(`<input[^>]*id="${escapeRegExp(id)}"[^>]*>`, 'i'));

  if (!match) {
    return null;
  }

  return /\schecked(?:=(?:""|"checked"))?/i.test(match[0]);
}

function extractSelectValue(html, id) {
  const match = String(html || '').match(new RegExp(`<select[^>]*id="${escapeRegExp(id)}"[^>]*>([\\s\\S]*?)</select>`, 'i'));

  if (!match) {
    return null;
  }

  const selected = match[1].match(/<option[^>]*value="([^"]*)"[^>]*selected/i);
  return selected ? decodeHtmlEntities(selected[1]) : null;
}

function extractCheckedRadioValue(html, name) {
  const match = String(html || '').match(
    new RegExp(`<input[^>]*name="${escapeRegExp(name)}"[^>]*value="([^"]*)"[^>]*checked`, 'i')
  );
  return match ? decodeHtmlEntities(match[1]) : null;
}

function extractMemberRowsFromHtml(html, containerId) {
  const source = String(html || '');
  const containerMatch = source.match(
    new RegExp(`<div id="${escapeRegExp(containerId)}"[^>]*>([\\s\\S]*?)</div>\\s*<a[^>]*href="[^"]*\\?new=${containerId === 'includes' ? 'include' : 'exclude'}"`, 'i')
  );

  if (!containerMatch) {
    return [];
  }

  const rowPattern = /<div data-id="([^"]+)"[\s\S]*?<a[^>]*href="([^"]+)"[\s\S]*?<div>\s*([^<]+?)\s*<\/div>[\s\S]*?<div class="text-xs font-light">\s*Model:\s*([^<]+?)\s*<\/div>/gi;
  const rows = [];
  let match;

  while ((match = rowPattern.exec(containerMatch[1]))) {
    rows.push({
      memberId: decodeHtmlEntities(match[1]),
      href: decodeHtmlEntities(match[2]),
      memberName: stripTags(match[3]),
      modelName: stripTags(match[4])
    });
  }

  return rows;
}

function parseBackupManifest(manifestPath) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const rootDir = path.dirname(manifestPath);
  const pageHtml = raw?.source?.pageHtml || '';
  const includeMemberRows = extractMemberRowsFromHtml(pageHtml, 'includes');
  const settings = {
    name: extractInputValue(pageHtml, 'form_name'),
    fade: extractCheckboxState(pageHtml, 'form_fade'),
    speakingAnimation: extractSelectValue(pageHtml, 'form_speaking_animation'),
    dim: extractSelectValue(pageHtml, 'form_dim'),
    icons: extractSelectValue(pageHtml, 'form_icons'),
    names: extractSelectValue(pageHtml, 'form_names'),
    nameSize: extractInputValue(pageHtml, 'form_name_size'),
    align: extractCheckedRadioValue(pageHtml, 'form[align]'),
    gap: extractSelectValue(pageHtml, 'form_gap'),
    layout: extractSelectValue(pageHtml, 'form_layout'),
    namePlacement: extractSelectValue(pageHtml, 'form_name_placement'),
    onlySpeaking: extractCheckboxState(pageHtml, 'form_only_speaking'),
    crop: extractSelectValue(pageHtml, 'form_crop'),
    preview: extractCheckboxState(pageHtml, 'form_preview')
  };

  const includeRows = (Array.isArray(raw?.source?.includeRows) ? raw.source.includeRows : []).map((row, index) => ({
    ...row,
    memberId: row.memberId || includeMemberRows[index]?.memberId || null
  }));
  const excludeRows = extractMemberRowsFromHtml(pageHtml, 'excludes');

  return {
    manifestPath,
    rootDir,
    manifest: raw,
    screenshotPath: fs.existsSync(path.join(rootDir, 'screenshot.png')) ? path.join(rootDir, 'screenshot.png') : null,
    sourcePageUrl: raw?.source?.pageUrl || null,
    sourceKind: raw?.source?.kind || null,
    windowBounds: raw?.appWindow?.bounds || null,
    includeRows,
    includeMemberRows,
    excludeRows,
    assetCount: Array.isArray(raw?.assets) ? raw.assets.length : 0,
    settings
  };
}

function buildBackupPreviewHtml(backup, channelId) {
  const screenshotUrl = backup.screenshotPath ? pathToFileURL(backup.screenshotPath).toString() : '';
  const settingEntries = [
    ['이름', backup.settings.name],
    ['말할 때 애니메이션', backup.settings.speakingAnimation],
    ['비발화 디밍', backup.settings.dim],
    ['뮤트/디프 아이콘', backup.settings.icons],
    ['이름 표시', backup.settings.names],
    ['이름 크기', backup.settings.nameSize],
    ['정렬', backup.settings.align],
    ['간격', backup.settings.gap],
    ['레이아웃', backup.settings.layout],
    ['이름 위치', backup.settings.namePlacement],
    ['말하는 멤버만', backup.settings.onlySpeaking === null ? null : (backup.settings.onlySpeaking ? '켜짐' : '꺼짐')],
    ['이미지 자르기', backup.settings.crop]
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');

  const summaryRows = [
    ['백업 시각', backup.manifest.exportedAt || '-'],
    ['원본 페이지', backup.sourcePageUrl || '-'],
    ['소스 유형', backup.sourceKind || '-'],
    ['포함 멤버', `${backup.includeRows.length}명`],
    ['포함 행(HTML)', `${backup.includeMemberRows.length}개`],
    ['제외 멤버', `${backup.excludeRows.length}개`],
    ['에셋 파일', `${backup.assetCount}개`]
  ];

  const includePreview = backup.includeRows
    .slice(0, 8)
    .map((row) => `<li><strong>${escapeHtml(row.memberName || '이름 없음')}</strong><span>${escapeHtml(row.modelName || '모델 없음')}</span></li>`)
    .join('');

  const settingsPreview = settingEntries
    .map(([label, value]) => `<li><strong>${escapeHtml(label)}</strong><span>${escapeHtml(String(value))}</span></li>`)
    .join('');

  return `
    <!doctype html>
    <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <title>Reactive 백업 불러오기</title>
        <style>
          body {
            margin: 0;
            background: #0f1012;
            color: #f5f5f5;
            font-family: "Segoe UI", sans-serif;
          }
          .shell {
            display: grid;
            grid-template-columns: 320px 1fr;
            min-height: 100vh;
          }
          .shot {
            padding: 18px;
            background: linear-gradient(180deg, #181a1f, #0f1012);
            border-right: 1px solid rgba(255, 255, 255, 0.08);
          }
          .shot img {
            width: 100%;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: #090909;
            object-fit: contain;
          }
          .meta {
            padding: 18px 20px 20px;
          }
          h1 {
            margin: 0 0 10px;
            font-size: 24px;
          }
          p {
            margin: 0;
            color: rgba(255, 255, 255, 0.72);
            line-height: 1.5;
          }
          .grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 16px;
            margin-top: 18px;
          }
          .card {
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 16px;
            padding: 14px 16px;
            background: rgba(255, 255, 255, 0.04);
          }
          .card h2 {
            margin: 0 0 12px;
            font-size: 15px;
          }
          ul {
            list-style: none;
            padding: 0;
            margin: 0;
          }
          li {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            padding: 6px 0;
            border-bottom: 1px solid rgba(255, 255, 255, 0.06);
            font-size: 13px;
          }
          li:last-child {
            border-bottom: 0;
          }
          strong {
            font-weight: 600;
          }
          span {
            color: rgba(255, 255, 255, 0.78);
            text-align: right;
          }
          .footer {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            margin-top: 18px;
          }
          button {
            border: 1px solid rgba(255, 255, 255, 0.18);
            border-radius: 999px;
            padding: 9px 15px;
            background: rgba(255, 255, 255, 0.08);
            color: #fff;
            font: inherit;
            cursor: pointer;
          }
          button.primary {
            background: #f0b400;
            border-color: #f0b400;
            color: #101010;
            font-weight: 700;
          }
          .note {
            margin-top: 14px;
            font-size: 12px;
            color: rgba(255, 255, 255, 0.65);
          }
        </style>
      </head>
      <body>
        <div class="shell">
          <div class="shot">
            ${screenshotUrl ? `<img src="${escapeHtml(screenshotUrl)}" alt="백업 스크린샷" />` : '<div class="note">스크린샷 없음</div>'}
          </div>
          <div class="meta">
            <h1>Reactive 백업 미리보기</h1>
            <p>이 백업의 메타데이터와 복원 가능한 설정을 확인한 뒤, 현재 로그인된 FugiTech 대시보드에 적용합니다.</p>
            <div class="grid">
              <section class="card">
                <h2>백업 정보</h2>
                <ul>${summaryRows.map(([label, value]) => `<li><strong>${escapeHtml(label)}</strong><span>${escapeHtml(String(value))}</span></li>`).join('')}</ul>
              </section>
              <section class="card">
                <h2>복원 가능한 설정</h2>
                <ul>${settingsPreview || '<li><strong>설정</strong><span>없음</span></li>'}</ul>
              </section>
              <section class="card" style="grid-column: 1 / -1;">
                <h2>포함 멤버 미리보기</h2>
                <ul>${includePreview || '<li><strong>멤버</strong><span>없음</span></li>'}</ul>
              </section>
            </div>
            <div class="note">현재 버전은 대시보드 소스 편집 페이지의 폼 설정을 자동 적용합니다. 포함 멤버/이미지 자체를 새로 업로드해 재생성하는 기능은 아직 지원하지 않습니다.</div>
            <div class="footer">
              <button id="open-folder">백업 폴더 열기</button>
              <button id="cancel">취소</button>
              <button id="apply" class="primary">적용</button>
            </div>
          </div>
        </div>
        <script>
          const { ipcRenderer } = require('electron');
          document.getElementById('cancel').addEventListener('click', () => ipcRenderer.send('${channelId}', 'cancel'));
          document.getElementById('open-folder').addEventListener('click', () => ipcRenderer.send('${channelId}', 'open-folder'));
          document.getElementById('apply').addEventListener('click', () => ipcRenderer.send('${channelId}', 'apply'));
        </script>
      </body>
    </html>
  `;
}

async function previewBackup(window, backup) {
  const modal = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 860,
    minHeight: 620,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    modal: true,
    parent: window,
    title: 'Reactive 백업 미리보기',
    icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#101010',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  const channelId = `preview:backup:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const html = buildBackupPreviewHtml(backup, channelId);

  const action = await new Promise((resolve) => {
    let settled = false;

    const finish = (value) => {
      if (settled) {
        return;
      }

      settled = true;
      ipcMain.removeAllListeners(channelId);
      resolve(value);
    };

    ipcMain.on(channelId, (_event, value) => {
      if (value === 'open-folder') {
        shell.openPath(backup.rootDir);
        return;
      }

      finish(value);

      if (!modal.isDestroyed()) {
        modal.close();
      }
    });

    modal.on('closed', () => finish('cancel'));
    modal.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });

  return action;
}

async function waitForSourceEditor(window) {
  await window.webContents.executeJavaScript(
    `
      new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const check = () => {
          if (document.querySelector('#form_name') && document.querySelector('form[phx-submit="submit"]')) {
            resolve(true);
            return;
          }

          if (Date.now() - startedAt > 15000) {
            reject(new Error('Reactive 소스 편집 화면을 찾지 못했습니다.'));
            return;
          }

          setTimeout(check, 150);
        };

        check();
      });
    `,
    true
  );
}

async function applyBackupToDashboard(backup) {
  if (!backup?.sourcePageUrl || !backup.sourcePageUrl.includes('/sources/')) {
    throw new Error('이 백업은 자동 적용 가능한 Reactive 소스 편집 페이지 정보가 없습니다.');
  }

  const targetWindow = openDashboardWindow();
  await targetWindow.loadURL(backup.sourcePageUrl);
  await waitForSourceEditor(targetWindow);

  const result = await targetWindow.webContents.executeJavaScript(
    `
      (() => {
        const backup = ${JSON.stringify({
          settings: backup.settings,
          includeRows: backup.includeRows,
          excludeRows: backup.excludeRows
        })};
        const applied = [];
        const missing = [];

        const dispatch = (element, type) => {
          element.dispatchEvent(new Event(type, { bubbles: true }));
        };

        const setInputValue = (selector, value) => {
          if (value === null || value === undefined || value === '') {
            return;
          }

          const element = document.querySelector(selector);

          if (!element) {
            missing.push(selector);
            return;
          }

          element.focus();
          element.value = String(value);
          dispatch(element, 'input');
          dispatch(element, 'change');
          applied.push(selector);
        };

        const setCheckboxValue = (selector, value) => {
          if (value === null || value === undefined) {
            return;
          }

          const element = document.querySelector(selector);

          if (!element) {
            missing.push(selector);
            return;
          }

          if (element.disabled) {
            missing.push(selector + ' (disabled)');
            return;
          }

          element.checked = Boolean(value);
          dispatch(element, 'input');
          dispatch(element, 'change');
          applied.push(selector);
        };

        const setSelectValue = (selector, value) => {
          if (value === null || value === undefined || value === '') {
            return;
          }

          const element = document.querySelector(selector);

          if (!element) {
            missing.push(selector);
            return;
          }

          if (element.disabled) {
            missing.push(selector + ' (disabled)');
            return;
          }

          const option = Array.from(element.options || []).find((candidate) => candidate.value === value);

          if (!option) {
            missing.push(selector + ' (option:' + value + ')');
            return;
          }

          element.value = value;
          dispatch(element, 'input');
          dispatch(element, 'change');
          applied.push(selector);
        };

        const setRadioValue = (name, value) => {
          if (!value) {
            return;
          }

          const selector = 'input[name="' + CSS.escape(name) + '"][value="' + CSS.escape(value) + '"]';
          const element = document.querySelector(selector);

          if (!element) {
            missing.push(selector);
            return;
          }

          if (element.disabled) {
            missing.push(selector + ' (disabled)');
            return;
          }

          element.checked = true;
          dispatch(element, 'input');
          dispatch(element, 'change');
          applied.push(selector);
        };

        setInputValue('#form_name', backup.settings.name);
        setCheckboxValue('#form_fade', backup.settings.fade);
        setSelectValue('#form_speaking_animation', backup.settings.speakingAnimation);
        setSelectValue('#form_dim', backup.settings.dim);
        setSelectValue('#form_icons', backup.settings.icons);
        setSelectValue('#form_names', backup.settings.names);
        setInputValue('#form_name_size', backup.settings.nameSize);
        setRadioValue('form[align]', backup.settings.align);
        setSelectValue('#form_gap', backup.settings.gap);
        setSelectValue('#form_layout', backup.settings.layout);
        setSelectValue('#form_name_placement', backup.settings.namePlacement);
        setCheckboxValue('#form_only_speaking', backup.settings.onlySpeaking);
        setSelectValue('#form_crop', backup.settings.crop);

        const submitButton = document.querySelector('button[type="submit"]');

        if (!submitButton) {
          missing.push('button[type="submit"]');
        } else {
          submitButton.click();
        }

        const currentIncludeRows = Array.from(document.querySelectorAll('#includes [data-id]')).map((element) => ({
          memberId: element.getAttribute('data-id') || '',
          memberName: element.querySelector('a > div > div')?.textContent?.trim() || ''
        }));
        const currentIncludeIds = new Set(currentIncludeRows.map((row) => row.memberId));
        const backupIncludeIds = new Set(
          (backup.includeRows || [])
            .map((row) => row.memberId)
            .filter(Boolean)
        );

        return {
          applied,
          missing,
          pageUrl: location.href,
          backupIncludeCount: (backup.includeRows || []).length,
          currentIncludeCount: currentIncludeRows.length,
          matchedIncludeCount: Array.from(backupIncludeIds).filter((value) => currentIncludeIds.has(value)).length
        };
      })();
    `,
    true
  );

  return result;
}

async function importBackup(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  const chosen = await dialog.showOpenDialog(window, {
    title: 'Reactive 백업 파일 선택',
    properties: ['openFile'],
    filters: [{ name: 'Reactive Export', extensions: ['json'] }]
  });

  if (chosen.canceled || !chosen.filePaths[0]) {
    return;
  }

  const manifestPath = chosen.filePaths[0];

  if (path.basename(manifestPath).toLowerCase() !== 'export.json') {
    throw new Error('내보내기 폴더 안의 export.json 파일을 선택해주세요.');
  }

  const backup = parseBackupManifest(manifestPath);
  const action = await previewBackup(window, backup);

  if (action !== 'apply') {
    return;
  }

  if (backup.windowBounds && window === mainWindow) {
    mainWindow.setBounds(clampBounds(backup.windowBounds));
    syncBoundsFromWindow(mainWindow);
  }

  const applyResult = await applyBackupToDashboard(backup);
  const summary = [
    `페이지: ${applyResult.pageUrl}`,
    `적용된 필드: ${applyResult.applied.length}개`,
    `누락/미지원 필드: ${applyResult.missing.length}개`,
    `백업 include 수: ${applyResult.backupIncludeCount}개`,
    `현재 페이지 include 수: ${applyResult.currentIncludeCount}개`,
    `ID 기준 일치: ${applyResult.matchedIncludeCount}개`
  ];

  if (applyResult.missing.length > 0) {
    summary.push('', '누락/미지원:', ...applyResult.missing.slice(0, 12));
  }

  dialog.showMessageBox(window, {
    type: 'info',
    title: '백업 적용 완료',
    message: 'Reactive 대시보드에 백업 설정 적용을 시도했습니다.',
    detail: summary.join('\n')
  });
}

function buildOverlayScript(currentState) {
  return `
    (() => {
      const overlayState = ${JSON.stringify(currentState)};
      const existing = document.getElementById('fugi-overlay-control-root');
      const existingStatus = document.getElementById('fugi-overlay-status-root');
      const existingHint = document.getElementById('fugi-overlay-hint-root');
      const diagnostics = overlayState.diagnostics || {};
      const hasRpcPort = Array.isArray(diagnostics.rpcPortsOpen) && diagnostics.rpcPortsOpen.length > 0;
      const needsStatus = Boolean(diagnostics.isWsl || !hasRpcPort);

      if (!overlayState.editMode && !needsStatus) {
        existing?.remove();
        existingStatus?.remove();
        existingHint?.remove();
        return;
      }

      if (existing) {
        existing.remove();
      }

      if (existingStatus) {
        existingStatus.remove();
      }

      if (existingHint) {
        existingHint.remove();
      }

      if (needsStatus) {
        const statusRoot = document.createElement('div');
        statusRoot.id = 'fugi-overlay-status-root';
        statusRoot.style.position = 'fixed';
        statusRoot.style.left = '12px';
        statusRoot.style.right = '12px';
        statusRoot.style.bottom = '12px';
        statusRoot.style.zIndex = '2147483646';
        statusRoot.style.display = 'flex';
        statusRoot.style.justifyContent = 'center';
        statusRoot.style.pointerEvents = 'none';

        const card = document.createElement('div');
        card.style.maxWidth = '680px';
        card.style.pointerEvents = 'auto';
        card.style.background = diagnostics.isWsl ? 'rgba(151, 40, 40, 0.9)' : 'rgba(24, 24, 24, 0.88)';
        card.style.border = '1px solid rgba(255, 255, 255, 0.18)';
        card.style.borderRadius = '16px';
        card.style.padding = '14px 16px';
        card.style.color = '#fff';
        card.style.fontFamily = 'Segoe UI, sans-serif';
        card.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.35)';
        card.style.backdropFilter = 'blur(12px)';

        const title = document.createElement('div');
        title.style.fontSize = '14px';
        title.style.fontWeight = '700';
        title.style.marginBottom = '6px';
        title.textContent = diagnostics.isWsl ? 'Windows 실행 필요' : 'Discord 연결 확인 필요';
        card.appendChild(title);

        const body = document.createElement('div');
        body.style.fontSize = '12px';
        body.style.lineHeight = '1.45';
        body.style.opacity = '0.96';
        body.textContent = diagnostics.isWsl
          ? '현재 WSL/Linux 환경에서 실행 중입니다. FugiTech는 Discord Desktop RPC(127.0.0.1:6463~6472)에 직접 붙어야 해서 Windows에서 앱을 실행해야 정상 동작합니다.'
          : 'Discord Desktop RPC 포트를 찾지 못했습니다. Discord 데스크톱 앱이 실행 중이고 로그인되어 있는지, 그리고 음성 채널에 들어가 있는지 확인하세요.';
        card.appendChild(body);

        const actions = document.createElement('div');
        actions.style.display = 'flex';
        actions.style.flexWrap = 'wrap';
        actions.style.gap = '8px';
        actions.style.marginTop = '12px';

        const makeButton = (label, onClick) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.style.border = '1px solid rgba(255, 255, 255, 0.24)';
          button.style.borderRadius = '999px';
          button.style.padding = '7px 11px';
          button.style.background = 'rgba(255, 255, 255, 0.12)';
          button.style.color = '#fff';
          button.style.cursor = 'pointer';
          button.style.font = 'inherit';
          button.addEventListener('click', onClick);
          return button;
        };

        actions.appendChild(makeButton('권한/로그인 창 열기', () => window.fugiOverlay.openDashboard()));
        actions.appendChild(makeButton('다시 확인', async () => {
          await window.fugiOverlay.refreshDiagnostics();
          window.location.reload();
        }));
        card.appendChild(actions);
        statusRoot.appendChild(card);
        document.documentElement.appendChild(statusRoot);
      }

      if (!overlayState.editMode) {
        if (overlayState.clickThrough) {
          const hintRoot = document.createElement('div');
          hintRoot.id = 'fugi-overlay-hint-root';
          hintRoot.style.position = 'fixed';
          hintRoot.style.top = '12px';
          hintRoot.style.right = '12px';
          hintRoot.style.zIndex = '2147483645';
          hintRoot.style.pointerEvents = 'none';

          const hint = document.createElement('div');
          hint.style.padding = '7px 10px';
          hint.style.background = 'rgba(0, 0, 0, 0.62)';
          hint.style.border = '1px solid rgba(255, 255, 255, 0.16)';
          hint.style.borderRadius = '999px';
          hint.style.fontFamily = 'Segoe UI, sans-serif';
          hint.style.fontSize = '11px';
          hint.style.color = '#fff';
          hint.style.userSelect = 'none';
          hint.textContent = '클릭 스루 켜짐 · 메뉴는 Ctrl+Shift+M';
          hintRoot.appendChild(hint);
          document.documentElement.appendChild(hintRoot);
        }
        return;
      }

      const root = document.createElement('div');
      root.id = 'fugi-overlay-control-root';
      root.style.position = 'fixed';
      root.style.inset = '0';
      root.style.zIndex = '2147483647';
      root.style.pointerEvents = 'none';
      root.style.boxSizing = 'border-box';
      root.style.border = '2px dashed rgba(255, 255, 255, 0.85)';
      root.style.background = 'rgba(0, 0, 0, 0.06)';

      const makeHandle = (style, cursor, resize) => {
        const handle = document.createElement('div');
        Object.assign(handle.style, style, {
          position: 'fixed',
          pointerEvents: 'auto',
          cursor,
          zIndex: '2147483647'
        });
        handle.addEventListener('pointerdown', (event) => startResize(event, resize));
        root.appendChild(handle);
      };

      const dragBar = document.createElement('div');
      dragBar.style.position = 'fixed';
      dragBar.style.left = '0';
      dragBar.style.top = '0';
      dragBar.style.right = '0';
      dragBar.style.height = '40px';
      dragBar.style.pointerEvents = 'auto';
      dragBar.style.cursor = 'move';
      dragBar.style.background = 'linear-gradient(90deg, rgba(0, 0, 0, 0.7), rgba(40, 40, 40, 0.45))';
      dragBar.style.borderBottom = '1px solid rgba(255, 255, 255, 0.28)';
      dragBar.style.display = 'flex';
      dragBar.style.alignItems = 'center';
      dragBar.style.justifyContent = 'space-between';
      dragBar.style.padding = '0 12px';
      dragBar.style.fontFamily = 'Segoe UI, sans-serif';
      dragBar.style.fontSize = '12px';
      dragBar.style.color = '#fff';
      dragBar.style.userSelect = 'none';
      dragBar.style.webkitAppRegion = 'drag';
      dragBar.innerHTML = '<span>편집 모드: 드래그로 이동, 모서리/변으로 크기 조절, 우클릭으로 종료</span>';

      const exitButton = document.createElement('button');
      exitButton.type = 'button';
      exitButton.textContent = '편집 종료';
      exitButton.style.pointerEvents = 'auto';
      exitButton.style.border = '1px solid rgba(255, 255, 255, 0.35)';
      exitButton.style.borderRadius = '999px';
      exitButton.style.padding = '5px 10px';
      exitButton.style.background = 'rgba(255, 255, 255, 0.14)';
      exitButton.style.color = '#fff';
      exitButton.style.cursor = 'pointer';
      exitButton.style.font = 'inherit';
      exitButton.style.webkitAppRegion = 'no-drag';
      exitButton.addEventListener('click', () => window.fugiOverlay.setEditMode(false));
      dragBar.appendChild(exitButton);
      root.appendChild(dragBar);

      const badge = document.createElement('div');
      badge.style.position = 'fixed';
      badge.style.left = '12px';
      badge.style.bottom = '12px';
      badge.style.pointerEvents = 'none';
      badge.style.padding = '6px 10px';
      badge.style.background = 'rgba(0, 0, 0, 0.52)';
      badge.style.border = '1px solid rgba(255, 255, 255, 0.18)';
      badge.style.borderRadius = '999px';
      badge.style.fontFamily = 'Segoe UI, sans-serif';
      badge.style.fontSize = '11px';
      badge.style.color = '#fff';
      badge.style.userSelect = 'none';
      badge.textContent = 'Always On Top';
      root.appendChild(badge);

      const resizeHandles = [
        [{ left: '0', top: '0', width: '16px', height: '16px' }, 'nwse-resize', { left: true, top: true }],
        [{ right: '0', top: '0', width: '16px', height: '16px' }, 'nesw-resize', { right: true, top: true }],
        [{ left: '0', bottom: '0', width: '16px', height: '16px' }, 'nesw-resize', { left: true, bottom: true }],
        [{ right: '0', bottom: '0', width: '16px', height: '16px' }, 'nwse-resize', { right: true, bottom: true }],
        [{ left: '0', top: '18px', bottom: '18px', width: '8px' }, 'ew-resize', { left: true }],
        [{ right: '0', top: '18px', bottom: '18px', width: '8px' }, 'ew-resize', { right: true }],
        [{ left: '18px', right: '18px', top: '0', height: '8px' }, 'ns-resize', { top: true }],
        [{ left: '18px', right: '18px', bottom: '0', height: '8px' }, 'ns-resize', { bottom: true }]
      ];
      resizeHandles.forEach(([style, cursor, resize]) => makeHandle(style, cursor, resize));

      const stopTracking = {
        current: null
      };

      function trackPointer(event, onMove) {
        event.preventDefault();
        event.stopPropagation();

        let lastX = event.clientX;
        let lastY = event.clientY;

        const move = (moveEvent) => {
          const dx = moveEvent.clientX - lastX;
          const dy = moveEvent.clientY - lastY;
          lastX = moveEvent.clientX;
          lastY = moveEvent.clientY;
          onMove(dx, dy);
        };

        const stop = () => {
          window.removeEventListener('pointermove', move, true);
          window.removeEventListener('pointerup', stop, true);
          window.removeEventListener('pointercancel', stop, true);
          stopTracking.current = null;
        };

        stopTracking.current?.();
        stopTracking.current = stop;

        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', stop, true);
        window.addEventListener('pointercancel', stop, true);
      }

      function startResize(event, resize) {
        trackPointer(event, (dx, dy) => {
          window.fugiOverlay.resizeWindow({ dx, dy, resize });
        });
      }

      document.documentElement.appendChild(root);
    })();
  `;
}

async function applyOverlay(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  try {
    await window.webContents.insertCSS(`
      html, body {
        background: transparent !important;
      }

      body {
        margin: 0 !important;
      }
    `);

    await window.webContents.executeJavaScript(buildOverlayScript(state), true);
  } catch (_error) {
    // Ignore transient load/injection errors during navigation.
  }
}

function isRunningInWsl() {
  return Boolean(process.env.WSL_DISTRO_NAME) || os.release().toLowerCase().includes('microsoft');
}

function probePort(port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (open) => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve(open);
    };

    socket.setTimeout(350);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));

    try {
      socket.connect(port, '127.0.0.1');
    } catch (_error) {
      finish(false);
    }
  });
}

async function refreshDiagnostics() {
  const rpcPortsOpen = [];

  for (const port of RPC_PORTS) {
    // Probe sequentially to avoid spamming Discord's local RPC listener.
    // The first open port is enough for a healthy FugiTech session.
    // Keep collecting all open ports for debugging clarity.
    // eslint-disable-next-line no-await-in-loop
    if (await probePort(port)) {
      rpcPortsOpen.push(port);
    }
  }

  state.diagnostics = {
    checkedAt: new Date().toISOString(),
    isWsl: isRunningInWsl(),
    rpcPortsOpen
  };

  saveState();
  broadcastState();

  return state.diagnostics;
}

async function fetchBinary(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to download asset: ${response.status} ${response.statusText}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  return {
    buffer,
    contentType: response.headers.get('content-type') || 'application/octet-stream'
  };
}

function extensionFromUrl(url, contentType) {
  try {
    const parsed = new URL(url);
    const ext = path.extname(parsed.pathname);

    if (ext) {
      return ext.toLowerCase();
    }
  } catch (_error) {
    // Ignore malformed URLs and fall back to content type.
  }

  if (contentType.includes('png')) return '.png';
  if (contentType.includes('gif')) return '.gif';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  if (contentType.includes('svg')) return '.svg';

  return '.bin';
}

async function collectExportPayload(window) {
  return window.webContents.executeJavaScript(
    `
      (async () => {
        const normalizeUrl = (value) => {
          try {
            return new URL(value, location.href).toString();
          } catch (_error) {
            return null;
          }
        };

        const textOf = (element) => (element?.innerText || element?.textContent || '').replace(/\\s+/g, ' ').trim();

        const extractEmbedExport = async () => {
          const embedElement = document.getElementById('embed');
          const workerSourceElement = document.querySelector('[data-worker-src]');

          if (!embedElement || !workerSourceElement) {
            return null;
          }

          let embedConfig;

          try {
            embedConfig = JSON.parse(embedElement.dataset.config || '{}');
          } catch (_error) {
            return null;
          }

          if (!embedConfig?.id || !embedConfig?.embed) {
            return null;
          }

          const workerUrl = normalizeUrl(workerSourceElement.getAttribute('data-worker-src'));

          if (!workerUrl) {
            return null;
          }

          return new Promise((resolve, reject) => {
            const useSharedWorker = typeof SharedWorker !== 'undefined';
            const worker = useSharedWorker
              ? new SharedWorker(workerUrl, { type: 'module' })
              : new Worker(workerUrl, { type: 'module' });
            const port = useSharedWorker ? worker.port : worker;
            let requestId = 1;
            let finished = false;

            const cleanup = () => {
              try {
                port.removeEventListener?.('message', onMessage);
              } catch (_error) {
                // Ignore cleanup races.
              }

              try {
                port.close?.();
              } catch (_error) {
                // Ignore cleanup races.
              }

              try {
                worker.terminate?.();
              } catch (_error) {
                // Ignore cleanup races.
              }
            };

            const settle = (fn, value) => {
              if (finished) {
                return;
              }

              finished = true;
              cleanup();
              fn(value);
            };

            const timeout = setTimeout(() => {
              settle(reject, new Error('Timed out while waiting for Reactive worker data.'));
            }, 7000);

            const onMessage = (event) => {
              const payload = event.data || {};

              if (payload.ping) {
                port.postMessage({ pong: true });
                return;
              }

              if (payload.event === 'embed') {
                clearTimeout(timeout);
                settle(resolve, {
                  kind: 'embed',
                  pageUrl: location.href,
                  title: document.title,
                  embedConfig,
                  exportData: payload.data
                });
              }
            };

            port.addEventListener?.('message', onMessage);
            port.onmessage = onMessage;
            port.start?.();
            port.postMessage({
              id: requestId++,
              name: 'config',
              data: [{ type: 'embed', ...embedConfig }]
            });
          });
        };

        const extractDomSnapshot = () => {
          const isVisible = (element) => {
            if (!element) {
              return false;
            }

            const style = getComputedStyle(element);
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
          };

          const findSectionHeading = (label) =>
            Array.from(document.querySelectorAll('body *')).find((element) => textOf(element) === label && isVisible(element));

          const createTextNodeEntries = () => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
              acceptNode(node) {
                const value = (node.nodeValue || '').replace(/\\s+/g, ' ').trim();
                const parent = node.parentElement;

                if (!value || !parent || !isVisible(parent)) {
                  return NodeFilter.FILTER_REJECT;
                }

                return NodeFilter.FILTER_ACCEPT;
              }
            });
            const entries = [];

            while (walker.nextNode()) {
              const node = walker.currentNode;
              const range = document.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              range.detach?.();

              if (!rect || rect.width <= 0 || rect.height <= 0) {
                continue;
              }

              entries.push({
                text: (node.nodeValue || '').replace(/\\s+/g, ' ').trim(),
                rect: {
                  left: rect.left,
                  right: rect.right,
                  top: rect.top,
                  bottom: rect.bottom,
                  width: rect.width,
                  height: rect.height
                }
              });
            }

            return entries;
          };

          const extractIncludeRows = (imageEntries) => {
            const includeHeading = findSectionHeading('Include:') || findSectionHeading('Include');
            const excludeHeading = findSectionHeading('Exclude:') || findSectionHeading('Exclude');

            if (!includeHeading) {
              return [];
            }

            const includeRect = includeHeading.getBoundingClientRect();
            const excludeRect = excludeHeading?.getBoundingClientRect();
            const textEntries = createTextNodeEntries();
            const stateOrder = ['speaking', 'inactive', 'muted', 'deafened'];
            const groupedRows = [];
            const sortedImages = [...imageEntries]
              .map((entry) => ({
                ...entry,
                centerY: entry.rect.top + entry.rect.height / 2
              }))
              .sort((a, b) => (a.centerY - b.centerY) || (a.rect.left - b.rect.left));

            for (const image of sortedImages) {
              const lastGroup = groupedRows[groupedRows.length - 1];

              if (!lastGroup || Math.abs(lastGroup.centerY - image.centerY) > 24) {
                groupedRows.push({
                  centerY: image.centerY,
                  images: [image]
                });
                continue;
              }

              lastGroup.images.push(image);
              lastGroup.centerY = (lastGroup.centerY * (lastGroup.images.length - 1) + image.centerY) / lastGroup.images.length;
            }

            return groupedRows
              .map((group) => {
                const images = group.images.sort((a, b) => a.rect.left - b.rect.left);
                const top = Math.min(...images.map((image) => image.rect.top));
                const bottom = Math.max(...images.map((image) => image.rect.bottom));
                const left = Math.min(...images.map((image) => image.rect.left));

                if (images.length < 4 || top < includeRect.bottom - 8) {
                  return null;
                }

                if (excludeRect && left >= excludeRect.left - 16) {
                  return null;
                }

                const texts = textEntries
                  .filter((entry) => entry.rect.bottom >= top - 10 && entry.rect.top <= bottom + 10 && entry.rect.right < left - 8)
                  .map((entry) => entry.text)
                  .filter(Boolean);

                const uniqueTexts = Array.from(new Set(texts));
                const memberName = uniqueTexts[0] || null;
                const modelLabel = uniqueTexts.find((entry) => /^Model:/i.test(entry)) || uniqueTexts[1] || null;
                const modelName = modelLabel ? modelLabel.replace(/^Model:\\s*/i, '') : null;

                return {
                  memberName,
                  modelName,
                  images: images.slice(0, 4).map((image, index) => ({
                    state: stateOrder[index] || ('state-' + (index + 1)),
                    stateOrder: index,
                    src: image.src,
                    alt: image.alt,
                    width: image.width,
                    height: image.height
                  }))
                };
              })
              .filter(Boolean);
          };

          const imageEntries = Array.from(document.images)
            .map((image, index) => {
              const rect = image.getBoundingClientRect();

              return {
              index,
              src: normalizeUrl(image.currentSrc || image.src),
              alt: image.alt || '',
              width: image.naturalWidth || image.width || 0,
              height: image.naturalHeight || image.height || 0,
              rect: {
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height
              }
            };
            })
            .filter((entry) => entry.src);

          const customSection = Array.from(document.querySelectorAll('*')).find((element) => /^Custom:/i.test(textOf(element)));
          const headings = ['Cross-fade Effect', 'Speaking Animation', 'Dim non-speaking images', 'Show mute/deaf icons', 'Show names', 'Name size', 'Image alignment', 'Image Spacing', 'Image Layout', 'Name Placement', 'Only Show Speaking Members', 'Crop Images', 'Include', 'Exclude'];
          const labeledText = headings
            .map((heading) => {
              const element = Array.from(document.querySelectorAll('*')).find((candidate) => textOf(candidate).includes(heading));
              return element ? { heading, text: textOf(element) } : null;
            })
            .filter(Boolean);

          return {
            kind: 'dom-snapshot',
            pageUrl: location.href,
            title: document.title,
            pageText: document.body?.innerText || '',
            pageHtml: document.documentElement?.outerHTML || '',
            customSectionText: customSection ? textOf(customSection.parentElement || customSection) : '',
            labeledText,
            includeRows: extractIncludeRows(imageEntries),
            images: imageEntries
          };
        };

        const embedExport = await extractEmbedExport().catch(() => null);
        return embedExport || extractDomSnapshot();
      })();
    `,
    true
  );
}

function buildAssetPlan(exportPayload) {
  if (exportPayload.kind === 'embed') {
    const seen = new Set();
    const assets = [];

    for (const member of exportPayload.exportData?.members || []) {
      if (!member?.model) {
        continue;
      }

      const baseName = sanitizeFileName(`${member.name || member.id}-${member.id}`);
      const modelUrls = {
        speaking: member.model.speaking,
        inactive: member.model.inactive,
        muted: member.model.muted,
        deafened: member.model.deafened
      };

      for (const [stateName, url] of Object.entries(modelUrls)) {
        if (!url || seen.has(url)) {
          continue;
        }

        seen.add(url);
        assets.push({
          url,
          relativePath: path.join('images', `${baseName}-${stateName}`)
        });
      }
    }

    return assets;
  }

  if (exportPayload.kind === 'dom-snapshot') {
    if (Array.isArray(exportPayload.includeRows) && exportPayload.includeRows.length > 0) {
      const seen = new Set();
      const assets = [];

      for (const row of exportPayload.includeRows) {
        const rowBaseName = sanitizeFileName(`${row.memberName || 'member'}-${row.modelName || 'model'}`);

        for (const image of row.images || []) {
          if (!image?.src || seen.has(image.src)) {
            continue;
          }

          seen.add(image.src);
          assets.push({
            url: image.src,
            relativePath: path.join('images', rowBaseName, `${image.state}`)
          });
        }
      }

      if (assets.length > 0) {
        return assets;
      }
    }

    return (exportPayload.images || []).map((image, index) => ({
      url: image.src,
      relativePath: path.join('images', `${String(index + 1).padStart(3, '0')}-${sanitizeFileName(image.alt || 'image')}`)
    }));
  }

  return [];
}

async function exportCurrentView(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  const chosen = await dialog.showOpenDialog(window, {
    title: '내보낼 폴더 선택',
    properties: ['openDirectory', 'createDirectory']
  });

  if (chosen.canceled || !chosen.filePaths[0]) {
    return;
  }

  const exportPayload = await collectExportPayload(window);
  const exportName = `ReactiveExport-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const exportRoot = path.join(chosen.filePaths[0], exportName);
  const imagesRoot = path.join(exportRoot, 'images');
  const assetPlan = buildAssetPlan(exportPayload);
  const screenshot = await window.webContents.capturePage();

  fs.mkdirSync(imagesRoot, { recursive: true });

  const assetManifest = [];

  for (const asset of assetPlan) {
    try {
      // Download sequentially to keep exports deterministic and reduce load on remote hosts.
      // eslint-disable-next-line no-await-in-loop
      const { buffer, contentType } = await fetchBinary(asset.url);
      const extension = extensionFromUrl(asset.url, contentType);
      const relativeFile = `${asset.relativePath}${extension}`;
      const filePath = path.join(exportRoot, relativeFile);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, buffer);
      assetManifest.push({
        url: asset.url,
        file: relativeFile.replace(/\\\\/g, '/'),
        contentType
      });
    } catch (error) {
      assetManifest.push({
        url: asset.url,
        error: error.message
      });
    }
  }

  const exportManifest = {
    exportedAt: new Date().toISOString(),
    appWindow: {
      title: window.getTitle(),
      bounds: window.getBounds()
    },
    source: exportPayload,
    assets: assetManifest
  };

  fs.writeFileSync(path.join(exportRoot, 'export.json'), JSON.stringify(exportManifest, null, 2));
  fs.writeFileSync(path.join(exportRoot, 'screenshot.png'), screenshot.toPNG());

  if (exportPayload.kind === 'dom-snapshot') {
    fs.writeFileSync(path.join(exportRoot, 'page.html'), exportPayload.pageHtml || '');
    fs.writeFileSync(path.join(exportRoot, 'page.txt'), exportPayload.pageText || '');
  }

  shell.openPath(exportRoot);
}

function startDiscordProxy() {
  if (discordProxy?.ready) {
    return discordProxy.ready;
  }

  const server = http.createServer((req, res) => {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS'
    });
    res.end();
  });

  const wsServer = new WebSocket.Server({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    let parsed;

    try {
      parsed = new URL(request.url, 'http://127.0.0.1');
    } catch (_error) {
      socket.destroy();
      return;
    }

    const match = parsed.pathname.match(/^\/discord-rpc\/(64(?:6[3-9]|7[0-2]))(\/.*)?$/);

    if (!match) {
      socket.destroy();
      return;
    }

    const targetPort = Number(match[1]);
    const targetPath = match[2] || '/';
    const targetUrl = `ws://127.0.0.1:${targetPort}${targetPath}${parsed.search}`;

    wsServer.handleUpgrade(request, socket, head, (clientSocket) => {
      const upstream = new WebSocket(targetUrl, {
        perMessageDeflate: false
      });

      let closed = false;

      const closeBoth = () => {
        if (closed) {
          return;
        }

        closed = true;

        try {
          clientSocket.close();
        } catch (_error) {
          // Ignore close races.
        }

        try {
          upstream.close();
        } catch (_error) {
          // Ignore close races.
        }
      };

      upstream.on('open', () => {
        clientSocket.on('message', (data, isBinary) => {
          if (upstream.readyState === WebSocket.OPEN) {
            upstream.send(data, { binary: isBinary });
          }
        });

        upstream.on('message', (data, isBinary) => {
          if (clientSocket.readyState === WebSocket.OPEN) {
            clientSocket.send(data, { binary: isBinary });
          }
        });
      });

      upstream.on('error', closeBoth);
      upstream.on('close', closeBoth);
      clientSocket.on('error', closeBoth);
      clientSocket.on('close', closeBoth);
    });
  });

  discordProxy = {
    server,
    wsServer,
    port: null,
    ready: new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        discordProxy.port = typeof address === 'object' && address ? address.port : null;
        resolve(discordProxy.port);
      });
    })
  };

  return discordProxy.ready;
}

function maybeRedirectDiscordRpc(details) {
  if (!discordProxy?.port) {
    return null;
  }

  let parsed;

  try {
    parsed = new URL(details.url);
  } catch (_error) {
    return null;
  }

  if (parsed.hostname !== '127.0.0.1') {
    return null;
  }

  const port = Number(parsed.port);

  if (!RPC_PORTS.includes(port)) {
    return null;
  }

  const path = parsed.pathname || '/';
  const proxiedPath = `/discord-rpc/${port}${path}${parsed.search}`;

  if (parsed.protocol === 'ws:') {
    return `ws://127.0.0.1:${discordProxy.port}${proxiedPath}`;
  }

  if (parsed.protocol === 'http:') {
    return `http://127.0.0.1:${discordProxy.port}${proxiedPath}`;
  }

  return null;
}

function installSessionProxy(session) {
  if (sessionConfigured) {
    return;
  }

  sessionConfigured = true;
  session.webRequest.onBeforeRequest((details, callback) => {
    const redirectURL = maybeRedirectDiscordRpc(details);

    if (redirectURL) {
      callback({ redirectURL });
      return;
    }

    callback({});
  });
}

function setEditMode(window, enabled) {
  state.editMode = Boolean(enabled);
  saveState();
  broadcastState();
  applyClickThrough(window);
  applyOverlay(window);
}

function setClickThrough(window, enabled) {
  state.clickThrough = Boolean(enabled);
  saveState();
  broadcastState();
  applyClickThrough(window);
  applyOverlay(window);
}

function setAlwaysOnTop(window, enabled) {
  state.alwaysOnTop = Boolean(enabled);
  window.setAlwaysOnTop(state.alwaysOnTop, 'screen-saver');
  saveState();
  broadcastState();
}

function resizeWindow(window, payload) {
  const { dx = 0, dy = 0, resize = {} } = payload || {};
  const bounds = window.getBounds();
  let next = { ...bounds };

  if (resize.left) {
    next.x += dx;
    next.width -= dx;
  }

  if (resize.right) {
    next.width += dx;
  }

  if (resize.top) {
    next.y += dy;
    next.height -= dy;
  }

  if (resize.bottom) {
    next.height += dy;
  }

  if (next.width < MIN_WIDTH) {
    if (resize.left) {
      next.x -= MIN_WIDTH - next.width;
    }
    next.width = MIN_WIDTH;
  }

  if (next.height < MIN_HEIGHT) {
    if (resize.top) {
      next.y -= MIN_HEIGHT - next.height;
    }
    next.height = MIN_HEIGHT;
  }

  window.setBounds(clampBounds(next));
  syncBoundsFromWindow(window);
}

async function promptForUrl(window) {
  if (!window || window.isDestroyed()) {
    return;
  }

  const modal = new BrowserWindow({
    width: 560,
    height: 220,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    modal: true,
    parent: window,
    title: 'FugiTech 링크 변경',
    icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#181818',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  const channelId = `prompt:url:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const html = `
    <!doctype html>
    <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <title>FugiTech 링크 변경</title>
        <style>
          body {
            margin: 0;
            background: #181818;
            color: #fff;
            font-family: "Segoe UI", sans-serif;
          }
          .wrap {
            padding: 18px;
          }
          h1 {
            margin: 0 0 10px;
            font-size: 20px;
            font-weight: 700;
          }
          p {
            margin: 0 0 12px;
            color: rgba(255, 255, 255, 0.82);
            font-size: 13px;
          }
          input {
            width: 100%;
            box-sizing: border-box;
            border: 1px solid rgba(255, 255, 255, 0.24);
            border-radius: 10px;
            padding: 11px 12px;
            background: #0f0f0f;
            color: #fff;
            font: inherit;
          }
          .actions {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            margin-top: 14px;
          }
          button {
            border: 1px solid rgba(255, 255, 255, 0.24);
            border-radius: 999px;
            padding: 8px 14px;
            background: rgba(255, 255, 255, 0.12);
            color: #fff;
            font: inherit;
            cursor: pointer;
          }
          button.primary {
            background: #f0b400;
            border-color: #f0b400;
            color: #181818;
            font-weight: 700;
          }
        </style>
      </head>
      <body>
        <div class="wrap">
          <h1>FugiTech 링크 변경</h1>
          <p>Reactive 커스텀 링크를 입력하세요.</p>
          <input id="url" value="${escapeHtml(state.url)}" />
          <div class="actions">
            <button id="cancel">취소</button>
            <button id="submit" class="primary">적용</button>
          </div>
        </div>
        <script>
          const { ipcRenderer } = require('electron');
          const input = document.getElementById('url');
          const submit = () => ipcRenderer.send('${channelId}', input.value);
          document.getElementById('submit').addEventListener('click', submit);
          document.getElementById('cancel').addEventListener('click', () => window.close());
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') submit();
            if (event.key === 'Escape') window.close();
          });
          input.focus();
          input.select();
        </script>
      </body>
    </html>
  `;

  const answer = await new Promise((resolve) => {
    let resolved = false;
    const finish = (value) => {
      if (resolved) {
        return;
      }

      resolved = true;
      ipcMain.removeAllListeners(channelId);
      resolve(value);
    };

    ipcMain.on(channelId, (_event, value) => {
      finish(value);
      if (!modal.isDestroyed()) {
        modal.close();
      }
    });

    modal.on('closed', () => finish(null));
    modal.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });

  if (answer === null) {
    return;
  }

  const nextUrl = String(answer).trim();

  if (!nextUrl) {
    return;
  }

  try {
    const parsed = new URL(nextUrl);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only HTTP(S) URLs are supported.');
    }

    state.url = parsed.toString();
    saveState();
    broadcastState();
    await window.loadURL(state.url);
  } catch (_error) {
    dialog.showErrorBox('잘못된 링크', '유효한 http/https 링크를 입력해주세요.');
  }
}

function showContextMenu(window) {
  const menu = buildControlMenu(window);

  menu.popup({ window });
}

function showMainWindow() {
  if ((!mainWindow || mainWindow.isDestroyed()) && reactiveInitialized) createWindow();
  if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); }
}

function openMenuAtCursor() {
  const { x, y } = screen.getCursorScreenPoint();
  const objectId = browserObjects?.windowAtPoint({ x, y });
  if (objectId) { browserObjects.popup(objectId, { x, y }); return; }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const menu = buildControlMenu(mainWindow);

  menu.popup({
    window: mainWindow,
    x,
    y
  });
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('PengTech Floating Viewer');
  refreshTrayMenu();
  tray.on('click', () => {
    browserObjects?.showAll();
    showMainWindow();
  });
  tray.on('right-click', () => {
    refreshTrayMenu();
    tray.popUpContextMenu();
  });
}

function configureSession(targetWindow) {
  const { session } = targetWindow.webContents;

  installSessionProxy(session);

  session.setPermissionCheckHandler((_webContents, _permission, requestingOrigin) => {
    if (!requestingOrigin) {
      return false;
    }

    return requestingOrigin.startsWith(REACTIVE_ORIGIN);
  });

  session.setPermissionRequestHandler((webContents, _permission, callback, details) => {
    const requestingUrl = details.requestingUrl || webContents.getURL();
    callback(Boolean(requestingUrl && requestingUrl.startsWith(REACTIVE_ORIGIN)));
  });
}

function openDashboardWindow() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.focus();
    return dashboardWindow;
  }

  dashboardWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#111111',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      webSecurity: false,
      allowRunningInsecureContent: true
    }
  });

  configureSession(dashboardWindow);
  dashboardWindow.webContents.setUserAgent(
    dashboardWindow.webContents.getUserAgent().replace(/ Electron\/[^ ]+/, '')
  );
  dashboardWindow.webContents.on('context-menu', () => {
    showContextMenu(dashboardWindow);
  });
  dashboardWindow.loadURL(DASHBOARD_URL);
  dashboardWindow.on('closed', () => {
    dashboardWindow = null;
  });

  return dashboardWindow;
}

function createWindow() {
  reactiveInitialized = true;
  mainWindow = new BrowserWindow({
    ...state.bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: state.alwaysOnTop,
    resizable: true,
    movable: true,
    skipTaskbar: false,
    icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico'),
    autoHideMenuBar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      webSecurity: false,
      allowRunningInsecureContent: true
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAlwaysOnTop(state.alwaysOnTop, 'screen-saver');
  configureSession(mainWindow);
  applyClickThrough(mainWindow);
  mainWindow.webContents.setUserAgent(
    mainWindow.webContents.getUserAgent().replace(/ Electron\/[^ ]+/, '')
  );

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('context-menu', () => {
    showContextMenu(mainWindow);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    applyOverlay(mainWindow);
  });

  mainWindow.on('moved', () => {
    syncBoundsFromWindow(mainWindow);
  });

  mainWindow.on('resized', () => {
    syncBoundsFromWindow(mainWindow);
    applyOverlay(mainWindow);
  });

  mainWindow.on('close', () => {
    syncBoundsFromWindow(mainWindow);
  });

  mainWindow.loadURL(state.url);
}

ipcMain.handle('app:get-state', () => state);
ipcMain.handle('app:refresh-diagnostics', () => refreshDiagnostics());

ipcMain.on('window:drag', (_event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const { dx = 0, dy = 0 } = payload || {};
  const [x, y] = mainWindow.getPosition();
  mainWindow.setPosition(Math.round(x + dx), Math.round(y + dy));
  syncBoundsFromWindow(mainWindow);
});

ipcMain.on('window:resize', (_event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  resizeWindow(mainWindow, payload);
  applyOverlay(mainWindow);
});

ipcMain.on('app:set-edit-mode', (_event, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  setEditMode(mainWindow, enabled);
});

ipcMain.on('app:open-dashboard', () => {
  openDashboardWindow();
});

let updateController;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { browserObjects?.showAll(); showMainWindow(); });
  app.whenReady().then(() => {
    statePath = path.join(app.getPath('userData'), 'fugitech-window-state.json');
    loadState();
    try {
      browserObjects = new BrowserObjectController({
        electron: { BrowserWindow, ipcMain, Menu, dialog, shell },
        store: new BrowserObjectStore(path.join(app.getPath('userData'), 'browser-objects.json')),
        icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.ico') : path.join(__dirname, 'assets/branding/app-icon-v1/icon.ico'),
        onChange: refreshTrayMenu, quit: () => app.quit()
      });
    } catch (error) {
      dialog.showErrorBox('브라우저 오브젝트 설정 확인', '기존 브라우저 설정 파일은 보존했습니다.\n' + error.message);
    }
    globalShortcut.register('CommandOrControl+Shift+M', openMenuAtCursor);
    let primaryReady;
    const startupWindow = new Promise(resolve => { primaryReady = resolve; });
    void startViewer({ browserObjects, createTray,
      installUpdates: () => {
        updateController = require('./windows-update/client.cjs').installUpdates({ app, dialog, Menu, BrowserWindow },
          require('./windows-update/config.json'), { startupWindow });
      },
      startDiscord: startDiscordProxy, refreshDiagnostics,
      createReactive: () => { createWindow(); primaryReady(mainWindow); }
    }).catch(error => dialog.showErrorBox('Discord 오브젝트 시작 실패', error.message));
    setInterval(() => { void refreshDiagnostics(); }, 5000);
    app.on('activate', () => { browserObjects?.showAll(); showMainWindow(); });
  });
}
app.on('before-quit', () => { browserObjects?.prepareForQuit(); });

app.on('window-all-closed', () => {
  if (!tray && process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  browserObjects?.dispose();
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
});
