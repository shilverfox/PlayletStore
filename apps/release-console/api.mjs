export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
const piece = (value) => encodeURIComponent(value);
export class ReleaseClient {
  #token = "";
  #controller = new AbortController();
  #epoch = 0;
  constructor({ base = "/api", fetchImpl } = {}) {
    if (!/^\/[A-Za-z0-9/_-]*$/.test(base) || base.startsWith("//"))
      throw Error("API must be a same-origin relative path");
    this.base = base.replace(/\/$/, "");
    // Browser fetch requires its Window receiver; never call it as a client method.
    this.fetch = fetchImpl
      ? (...args) => fetchImpl(...args)
      : globalThis.fetch.bind(globalThis);
    this.appId = "";
    this.environment = "staging";
  }
  login(token) {
    if (
      typeof token !== "string" ||
      token.length < 1 ||
      token.length > 4096 ||
      /[\r\n]/.test(token)
    )
      throw Error("Invalid credential");
    this.logout();
    this.#token = token;
  }
  logout() {
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#epoch++;
    this.#token = "";
    this.appId = "";
  }
  select(appId, environment) {
    if (
      !["development", "staging", "production"].includes(environment) ||
      !appId
    )
      throw Error("Choose app and environment");
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#epoch++;
    this.appId = appId;
    this.environment = environment;
  }
  scope() {
    if (!this.appId) throw Error("Choose an application");
    return `/v1/apps/${piece(this.appId)}/environments/${piece(this.environment)}`;
  }
  async request(
    route,
    {
      method = "GET",
      value,
      body,
      headers = {},
      global = false,
      key,
      signal,
    } = {},
  ) {
    if (!this.#token) throw new ApiError(401, "login-required");
    const epoch = this.#epoch;
    const h = { Authorization: `Bearer ${this.#token}`, ...headers };
    if (value !== undefined) h["Content-Type"] = "application/json";
    if (method !== "GET") h["Idempotency-Key"] = key ?? crypto.randomUUID();
    const response = await this.fetch(
      this.base + (global ? "" : this.scope()) + route,
      {
        method,
        headers: h,
        body: value !== undefined ? JSON.stringify(value) : body,
        signal: signal
          ? AbortSignal.any([this.#controller.signal, signal])
          : this.#controller.signal,
        redirect: "error",
        credentials: "omit",
      },
    );
    if (epoch !== this.#epoch) throw new ApiError(409, "scope-changed");
    let result;
    try {
      result = await response.json();
    } catch {
      throw new ApiError(response.status, "invalid-response");
    }
    if (epoch !== this.#epoch) throw new ApiError(409, "scope-changed");
    if (!response.ok)
      throw new ApiError(
        response.status,
        typeof result.error === "string" &&
          /^[A-Za-z0-9_-]+$/.test(result.error)
          ? result.error
          : "request-failed",
      );
    return result;
  }
  async upload(envelope, files, onProgress = () => {}) {
    const plan = uploadPlan(envelope, files);
    const epoch = this.#epoch;
    const opened = await this.request("/uploads", {
      method: "POST",
      value: envelope,
    });
    return this.#transfer(opened.uploadId, plan, onProgress, epoch);
  }
  async resumeUpload(uploadId, envelope, files, onProgress = () => {}) {
    const plan = uploadPlan(envelope, files),
      epoch = this.#epoch;
    const current = await this.request(`/uploads/${piece(uploadId)}`);
    if (current.artifactId !== envelope.manifest.artifactId)
      throw new ApiError(400, "upload-artifact-mismatch");
    if (current.status === "complete")
      return { artifactId: current.artifactId, status: "complete" };
    if (current.status !== "pending")
      throw new ApiError(409, "upload-not-pending");
    const completed = new Set(
      current.files
        .filter((file) => file.status === "complete")
        .map((file) => file.path),
    );
    return this.#transfer(
      uploadId,
      plan.filter((item) => !completed.has(item.path)),
      onProgress,
      epoch,
    );
  }
  async retryComplete(uploadId) {
    const current = await this.request(`/uploads/${piece(uploadId)}`);
    if (current.status === "complete")
      return { artifactId: current.artifactId, status: "complete" };
    if (current.status !== "pending")
      throw new ApiError(409, "upload-not-pending");
    if (current.files.some((file) => file.status !== "complete"))
      throw new ApiError(409, "upload-files-incomplete");
    return this.request(`/uploads/${piece(uploadId)}/complete`, {
      method: "POST",
      value: {},
    });
  }
  async #transfer(uploadId, plan, onProgress, epoch) {
    try {
      for (let i = 0; i < plan.length; i++) {
        if (epoch !== this.#epoch) throw new ApiError(409, "scope-changed");
        const item = plan[i];
        await this.request(`/uploads/${piece(uploadId)}/file`, {
          method: "PUT",
          body: item.file,
          headers: {
            "Content-Type": "application/octet-stream",
            "X-Artifact-Path": item.path,
          },
        });
        onProgress({
          uploadId,
          completed: i + 1,
          total: plan.length,
          path: item.path,
        });
      }
      if (epoch !== this.#epoch) throw new ApiError(409, "scope-changed");
      return await this.request(`/uploads/${piece(uploadId)}/complete`, {
        method: "POST",
        value: {},
      });
    } catch (error) {
      error.uploadId = uploadId;
      throw error;
    }
  }
}
export function uploadPlan(envelope, files) {
  if (
    envelope?.manifest?.schemaVersion !== 1 ||
    !Array.isArray(envelope.manifest.files) ||
    !envelope.signature?.value ||
    envelope.signature.algorithm !== "ecdsa-p256-sha256"
  )
    throw Error("Choose a complete signed artifact envelope");
  const byPath = new Map();
  for (const file of files) {
    let p = file.webkitRelativePath || file.name;
    if (file.webkitRelativePath) p = p.split("/").slice(1).join("/");
    if (byPath.has(p)) throw Error("Duplicate selected file path");
    byPath.set(p, file);
  }
  return envelope.manifest.files.map((item) => {
    if (
      typeof item.path !== "string" ||
      item.path.startsWith("/") ||
      item.path.split("/").some((p) => !p || p === "." || p === "..") ||
      /[\\%?#\x00-\x1f]/.test(item.path)
    )
      throw Error("Invalid manifest file path");
    const file = byPath.get(item.path);
    if (!file || file.size !== item.size)
      throw Error(`Missing or size mismatch: ${item.path}`);
    return { path: item.path, file };
  });
}
export function releaseSpec(
  envelopes,
  { buildSource, sdkVersion, osApi, capabilities },
) {
  if (!envelopes.length) throw Error("Select at least one artifact");
  if (!buildSource.trim()) throw Error("Build source is required");
  const variants = {};
  for (const { manifest: m } of envelopes) {
    const v = variants[m.platform];
    if (
      v &&
      (v.runtimeId !== m.runtimeId ||
        v.host.engineId !== m.engineId ||
        v.host.basePackageFingerprint !== m.basePackageFingerprint ||
        v.host.bundleFormat !== m.bundleFormat)
    )
      throw Error("Selected artifacts use different host runtimes");
    const host = {
      platform: m.platform,
      runtimeId: m.runtimeId,
      engineId: m.engineId,
      bundleFormat: m.bundleFormat,
      runtimeScope: m.runtimeScope,
      basePackageFingerprint: m.basePackageFingerprint,
      sdkVersion: sdkVersion[m.platform],
      sdkCapabilities: capabilities[m.platform],
      osApi: Number(osApi[m.platform]),
    };
    variants[m.platform] ??= { runtimeId: m.runtimeId, host, artifacts: {} };
    if (variants[m.platform].artifacts[m.moduleId])
      throw Error("Choose one artifact per platform/module");
    variants[m.platform].artifacts[m.moduleId] = m.artifactId;
  }
  return { schemaVersion: 1, buildSource, variants };
}
