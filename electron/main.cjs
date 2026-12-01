const { app, BrowserWindow, shell, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");

// App được phục vụ qua http://localhost:PORT (thay vì file://) để Google Identity Services
// chấp nhận nguồn gốc khi đăng nhập Google Drive. Cần thêm đúng địa chỉ này vào
// "Authorized JavaScript origins" của OAuth Client ID trên Google Cloud Console.
const APP_PORT = 47821;
const APP_ORIGIN = `http://localhost:${APP_PORT}`;
const DIST_DIR = path.join(__dirname, "..", "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

function getDataFilePath() {
  const folder = path.join(app.getPath("documents"), "LITSchedule");
  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true });
  }
  return path.join(folder, "LITSchedule_data.json");
}

ipcMain.handle("lit:readLocalFile", async () => {
  try {
    const filePath = getDataFilePath();
    if (!fs.existsSync(filePath)) {
      return { ok: true, filePath, data: null };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return { ok: true, filePath, data: parsed };
  } catch (err) {
    return { ok: false, filePath: getDataFilePath(), error: err.message };
  }
});

ipcMain.handle("lit:writeLocalFile", async (_event, payload) => {
  try {
    const filePath = getDataFilePath();
    // Ghi ra file tạm rồi đổi tên để không bị hỏng file nếu app tắt giữa chừng.
    const tmp = filePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, filePath: getDataFilePath(), error: err.message };
  }
});

// Dữ liệu localStorage của các bản cũ (chạy bằng file://) để chuyển sang nguồn gốc mới.
let legacyStorage = null;
ipcMain.on("lit:getLegacyStorage", (event) => {
  event.returnValue = legacyStorage;
});

async function readLegacyFileStorage() {
  const flag = path.join(app.getPath("userData"), "legacy-storage-migrated");
  if (fs.existsSync(flag)) return null;
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  try {
    await win.loadFile(path.join(__dirname, "blank.html"));
    const json = await win.webContents.executeJavaScript(
      "JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])))"
    );
    fs.writeFileSync(flag, new Date().toISOString(), "utf8");
    const data = JSON.parse(json);
    return Object.keys(data).length > 0 ? data : null;
  } catch {
    return null;
  } finally {
    win.destroy();
  }
}

function startStaticServer() {
  const handler = (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url, APP_ORIGIN).pathname);
      let filePath = path.normalize(path.join(DIST_DIR, urlPath));
      if (!filePath.startsWith(DIST_DIR)) {
        res.writeHead(403).end();
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, "index.html");
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    } catch {
      res.writeHead(500).end();
    }
  };

  // Chỉ lắng nghe trên máy này (IPv4 và IPv6 loopback), không mở ra mạng LAN.
  return new Promise((resolve, reject) => {
    const v4 = http.createServer(handler);
    v4.once("error", reject);
    v4.listen(APP_PORT, "127.0.0.1", () => {
      const v6 = http.createServer(handler);
      v6.once("error", () => {}); // máy không có IPv6 thì bỏ qua
      v6.listen(APP_PORT, "::1");
      resolve();
    });
  });
}

function isGoogleAuthUrl(url) {
  try {
    const host = new URL(url).hostname;
    return host === "accounts.google.com" || host.endsWith(".accounts.google.com");
  } catch {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 380,
    minHeight: 600,
    title: "LIT Schedule — Quản lý Lịch Dịch vụ, Khách hàng & Tài chính",
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    // Cửa sổ đăng nhập Google phải mở trong app để trả token về cho trang.
    if (isGoogleAuthUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true },
      };
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadURL(APP_ORIGIN + "/");
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    legacyStorage = await readLegacyFileStorage();
    if (!(!app.isPackaged && process.env.VITE_DEV_SERVER_URL)) {
      await startStaticServer();
    }
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
