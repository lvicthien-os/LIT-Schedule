const { contextBridge, ipcRenderer } = require("electron");

// Chỉ cấp quyền cho trang của app (không cấp cho cửa sổ đăng nhập Google).
const isAppPage = window.location.hostname === "localhost";

if (isAppPage) {
  // Chuyển dữ liệu từ bản cũ (chạy bằng file://) sang nguồn gốc mới, chỉ khi bản mới chưa có dữ liệu.
  // Chạy trước khi React đọc localStorage.
  try {
    const legacy = ipcRenderer.sendSync("lit:getLegacyStorage");
    if (legacy && typeof legacy === "object" && !window.localStorage.getItem("lit_schedule_gdrive_appts_v1")) {
      for (const [key, value] of Object.entries(legacy)) {
        if (key.startsWith("lit_schedule_") && typeof value === "string") {
          window.localStorage.setItem(key, value);
        }
      }
    }
  } catch {
    // bỏ qua
  }

  contextBridge.exposeInMainWorld("litDesktop", {
    readLocalFile: () => ipcRenderer.invoke("lit:readLocalFile"),
    writeLocalFile: (payload) => ipcRenderer.invoke("lit:writeLocalFile", payload),
  });
}
