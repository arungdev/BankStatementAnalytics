import api from "./client";

export const getUpdateStatus = () => api.get("/update/status", { timeout: 10000 });

export const getUpdateInstallation = () => api.get("/update/installation", { timeout: 10000 });

export const checkForUpdates = () => api.post("/update/check");

export const downloadUpdate = () => api.post("/update/download");

export const cancelDownload = () => api.post("/update/cancel-download");

export const applyUpdate = (silent = true) => api.post("/update/apply", { silent });
