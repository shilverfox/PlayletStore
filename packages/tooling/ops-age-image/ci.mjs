import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { hash, validateContext } from "./build-support.mjs";
const inputs = JSON.parse(
  fs.readFileSync(new URL("./inputs.json", import.meta.url), "utf8"),
);
export function jobPlan(id, digest, ownerNonce) {
  assert.match(id ?? "", /^[a-z][a-z0-9-]{7,47}$/, "invalid-job-id");
  assert.match(
    digest ?? "",
    /^[0-9a-f]{64}$/,
    "expected-context-digest-required",
  );
  assert.match(
    ownerNonce ?? "",
    /^[0-9a-f]{32}$/,
    "random-owner-nonce-required",
  );
  return {
    id,
    ownerNonce,
    contextSHA256: digest,
    imageTag: "foundation-ops-age:" + id + "-" + ownerNonce,
    container: "foundation-ops-age-" + id + "-" + ownerNonce,
    volume: "foundation-ops-age-evidence-" + id,
    labels: [
      "foundation.ops-age.job=" + id,
      "foundation.ops-age.nonce=" + ownerNonce,
    ],
    baseManifest: inputs.baseManifestDigest,
    platform: "linux/arm64",
  };
}
export function reservation(volume, plan, createdAt) {
  assert.equal(volume.Name, plan.volume, "reservation-name-mismatch");
  assert.equal(volume.Driver, "local", "local-volume-required");
  assert.equal(
    volume.Labels?.["foundation.ops-age.job"],
    plan.id,
    "reservation-job-mismatch",
  );
  assert.equal(
    volume.Labels?.["foundation.ops-age.nonce"],
    plan.ownerNonce,
    "reservation-owned-by-another-attempt",
  );
  assert.ok(
    typeof volume.CreatedAt === "string" &&
      Number.isFinite(Date.parse(volume.CreatedAt)),
    "reservation-created-at",
  );
  if (createdAt) assert.equal(volume.CreatedAt, createdAt, "reservation-ABA");
  return volume.CreatedAt;
}
async function boundedBody(response, limit) {
  assert.ok(response.body, "response-body-required");
  const chunks = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    assert.ok(size <= limit, "registry-response-size");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
export async function verifyRegistryManifest(fetcher = fetch, signal) {
  const requestSignal = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(60000),
  ]);
  const base = "https://public.ecr.aws";
  const tokenResponse = await fetcher(
    base +
      "/token/?service=public.ecr.aws&scope=repository:docker/library/node:pull",
    { signal: requestSignal, redirect: "error" },
  );
  assert.ok(tokenResponse.ok, "public-registry-token-unavailable");
  const { token } = JSON.parse(await boundedBody(tokenResponse, 64 * 1024));
  assert.ok(
    typeof token === "string" && token.length <= 16384,
    "public-registry-token-shape",
  );
  const response = await fetcher(
    base + "/v2/docker/library/node/manifests/" + inputs.baseManifestDigest,
    {
      signal: requestSignal,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.oci.image.manifest.v1+json",
      },
    },
  );
  assert.ok(response.ok, "pinned-manifest-unavailable");
  const bytes = await boundedBody(response, 2 * 1024 * 1024);
  assert.equal(
    "sha256:" + hash(bytes),
    inputs.baseManifestDigest,
    "registry-manifest-digest-mismatch",
  );
  const parsed = JSON.parse(bytes);
  assert.equal(
    parsed.config?.digest,
    inputs.baseConfigDigest,
    "registry-config-digest-mismatch",
  );
  return {
    manifestDigest: inputs.baseManifestDigest,
    configDigest: parsed.config.digest,
    bytes: bytes.length,
    retrievedFromOfficialRegistry: true,
    tokenSavedOrLogged: false,
  };
}
export function command(
  exe,
  args,
  {
    log,
    env = process.env,
    signal,
    timeout = 30000,
    maxBytes = 4 * 1024 * 1024,
    onStdout,
    allowUnlogged = false,
  } = {},
) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    let fd;
    let logUnavailable = false;
    try {
      fd = fs.openSync(
        log,
        fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          fs.constants.O_WRONLY |
          fs.constants.O_NOFOLLOW,
        0o600,
      );
    } catch (e) {
      if (!allowUnlogged) throw e;
      logUnavailable = true;
    }
    let child,
      timer,
      reason,
      bytes = 0,
      stdout = "",
      stderr = "";
    const decoders = {
      stdout: new StringDecoder("utf8"),
      stderr: new StringDecoder("utf8"),
    };
    const stop = (code) => {
      reason ??= code;
      if (child && !child.killed) child.kill("SIGKILL");
    };
    const abort = () => stop("command-cancelled");
    try {
      child = spawn(exe, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      if (fd !== undefined)
        try {
          fs.closeSync(fd);
        } catch {}
      reject(Error("command-spawn-failed"));
      return;
    }
    function chunk(data, kind) {
      bytes += data.length;
      if (bytes > maxBytes) {
        stop("command-output-limit");
        return;
      }
      try {
        let offset = 0;
        while (fd !== undefined && offset < data.length) {
          const written = fs.writeSync(fd, data, offset, data.length - offset);
          if (written <= 0) throw Error("short-log-write");
          offset += written;
        }
        if (kind === "stdout") {
          stdout += decoders.stdout.write(data);
          onStdout?.(data);
        } else stderr += decoders.stderr.write(data);
      } catch {
        if (allowUnlogged) {
          logUnavailable = true;
          if (fd !== undefined)
            try {
              fs.closeSync(fd);
            } catch {}
          fd = undefined;
          // Cleanup controls must still collect the complete bounded inspect/kill receipt.
          if (kind === "stdout") stdout += decoders.stdout.write(data);
          else stderr += decoders.stderr.write(data);
        } else stop("command-log-write-failed");
      }
    }
    child.stdout.on("data", (d) => chunk(d, "stdout"));
    child.stderr.on("data", (d) => chunk(d, "stderr"));
    child.on("error", () => {
      reason ??= "command-spawn-failed";
    });
    timer = setTimeout(() => stop("command-timeout"), timeout);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.once("close", (code, sig) => {
      stdout += decoders.stdout.end();
      stderr += decoders.stderr.end();
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (fd !== undefined)
        try {
          fs.closeSync(fd);
        } catch {
          if (allowUnlogged) logUnavailable = true;
          else reason ??= "command-log-close-failed";
        }
      if (reason) {
        const e = Error(reason);
        e.pid = child.pid;
        e.log = log;
        reject(e);
      } else
        resolve({
          code,
          signal: sig,
          pid: child.pid,
          stdout,
          stderr,
          log,
          logUnavailable,
        });
    });
  });
}
export function validateEvidence(result, state, plan, imageID, containerID) {
  assert.equal(state.State?.Status, "exited", "container-not-exited");
  assert.equal(state.State.ExitCode, 0, "container-failed");
  assert.equal(state.State.Running, false, "container-still-running");
  assert.equal(state.HostConfig.Privileged, false, "privileged-container");
  assert.notEqual(state.HostConfig.PidMode, "host", "host-pid-mode");
  assert.equal(
    Object.keys(state.HostConfig.PortBindings ?? {}).length,
    0,
    "published-port",
  );
  assert.equal(state.State.OOMKilled, false, "container-OOM");
  assert.equal(state.Image, imageID, "container-image-mismatch");
  assert.match(
    containerID ?? "",
    /^[0-9a-f]{64}$/,
    "created-container-ID-required",
  );
  assert.equal(state.Id, containerID, "container-ID-mismatch");
  assert.equal(
    state.Config.Labels?.["foundation.ops-age.nonce"],
    plan.ownerNonce,
  );
  assert.equal(state.Config.User, "10001:10001");
  assert.equal(state.Config.Labels?.["foundation.ops-age.job"], plan.id);
  assert.equal(state.HostConfig.ReadonlyRootfs, true);
  assert.equal(state.HostConfig.NetworkMode, "none");
  assert.equal(state.HostConfig.Memory, 768 * 1024 * 1024);
  assert.equal(state.HostConfig.PidsLimit, 128);
  assert.equal(state.HostConfig.NanoCpus, 2e9);
  assert.deepEqual(state.HostConfig.CapDrop, ["ALL"]);
  assert.ok(state.HostConfig.SecurityOpt.includes("no-new-privileges:true"));
  assert.equal(state.Mounts.length, 1);
  assert.deepEqual(
    {
      type: state.Mounts[0].Type,
      name: state.Mounts[0].Name,
      destination: state.Mounts[0].Destination,
      rw: state.Mounts[0].RW,
    },
    { type: "volume", name: plan.volume, destination: "/private", rw: true },
  );
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.status, "passed");
  assert.equal(result.job, plan.id);
  assert.equal(result.ownerNonce, plan.ownerNonce);
  assert.equal(result.contextSHA256, plan.contextSHA256);
  assert.equal(result.platform, "linux");
  assert.equal(result.architecture, "arm64");
  assert.equal(result.node, inputs.nodeVersion);
  assert.equal(result.python, "Python 3.11.2");
  assert.equal(result.age, "v" + inputs.age.version);
  assert.equal(result.uid, 10001);
  assert.equal(result.sourceFiles, inputs.sourceFiles.length);
  assert.equal(result.productionStateTouched, false);
  assert.equal(result.sigsumVerified, false);
  assert.equal(result.doctor.exclusivePublishSupported, true);
  assert.equal(result.doctor.ageBinaryDigestVerified, true);
  assert.equal(result.doctor.python39AndStrictArchive, true);
  assert.deepEqual(result.tests, {
    "default-ci": {
      pass: inputs.expectedTests.portablePass,
      fail: 0,
      skipped: inputs.expectedTests.defaultRealSkip,
    },
    "enabled-real": {
      pass: inputs.expectedTests.realPass,
      fail: 0,
      skipped: 0,
    },
  });
  return true;
}
export async function cleanupOwnedContainer(api, plan, imageID, containerID) {
  const own = (state) => {
    assert.equal(
      state.Config.Labels?.["foundation.ops-age.job"],
      plan.id,
      "cleanup-job",
    );
    assert.equal(
      state.Config.Labels?.["foundation.ops-age.nonce"],
      plan.ownerNonce,
      "cleanup-owner-nonce",
    );
    assert.equal(state.Image, imageID, "cleanup-image");
    assert.match(state.Id, /^[0-9a-f]{64}$/);
    if (containerID)
      assert.equal(state.Id, containerID, "cleanup-container-ABA");
    return state.Id;
  };
  const current = await api.inspect(containerID ?? plan.container, {
    missing: true,
  });
  if (!current) return { containerID, runtimeTerminated: false };
  const exactID = own(current);
  if (current.State.Running) {
    await api.run(["kill", "--signal", "KILL", exactID]);
    await api.run(["wait", exactID]);
  }
  const final = await api.inspect(exactID);
  assert.equal(own(final), exactID, "cleanup-ID-mismatch");
  return {
    containerID: exactID,
    runtimeTerminated: final.State.Status === "exited" && !final.State.Running,
  };
}
function privateParent(p) {
  assert.ok(
    path.isAbsolute(p) && fs.realpathSync(p) === p,
    "canonical-output-parent",
  );
  const s = fs.lstatSync(p);
  assert.ok(
    s.isDirectory() && s.uid === process.getuid() && (s.mode & 0o077) === 0,
    "private-output-parent",
  );
}
export async function executeJob({
  context,
  expectedContextSHA256,
  id,
  output,
  dockerContext,
  signal,
  environment = process.env,
}) {
  assert.equal(
    environment.FOUNDATION_OPS_AGE_IMAGE_TESTS,
    "1",
    "explicit-image-job-opt-in-required",
  );
  assert.equal(
    Number(process.versions.node.split(".")[0]),
    24,
    "node24-required",
  );
  signal = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(900000),
  ]);
  const plan = jobPlan(
    id,
    expectedContextSHA256,
    randomBytes(16).toString("hex"),
  );
  assert.match(
    dockerContext ?? "",
    /^[A-Za-z0-9_.-]{1,64}$/,
    "explicit-docker-context-required",
  );
  validateContext(context, plan.contextSHA256);
  privateParent(path.dirname(output));
  assert.ok(!fs.existsSync(output), "private-output-must-be-new");
  fs.mkdirSync(output, { mode: 0o700 });
  let sequence = 0,
    imageID,
    containerID,
    reservationCreatedAt,
    containerAttempted = false,
    runtimeTerminated = false,
    buildState = "not-started";
  const commands = [];
  let docker = ["--context", dockerContext],
    env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...(process.env.DOCKER_CONFIG
        ? { DOCKER_CONFIG: process.env.DOCKER_CONFIG }
        : {}),
      LANG: "C",
    };
  const run = async (
    args,
    { timeout = 30000, allowError = false, ignoreSignal = false } = {},
  ) => {
    const r = await command("docker", [...docker, ...args], {
      log: path.join(output, "command-" + ++sequence + ".log"),
      env,
      signal: ignoreSignal ? undefined : signal,
      timeout,
      allowUnlogged: ignoreSignal,
    });
    commands.push({
      args,
      code: r.code,
      signal: r.signal,
      privateLog: r.log,
      logUnavailable: r.logUnavailable,
    });
    if (!allowError) assert.equal(r.code, 0, "docker-command-failed");
    return r;
  };
  const inspect = async (
    kind,
    name,
    { missing = false, ignoreSignal = false } = {},
  ) => {
    const r = await run([kind, "inspect", name], {
      allowError: true,
      ignoreSignal,
    });
    if (r.code !== 0) {
      assert.ok(
        missing && /No such (?:image|container)|no such volume/.test(r.stderr),
        "docker-inspect-failed",
      );
      return null;
    }
    return JSON.parse(r.stdout)[0];
  };
  const verifyReservation = async () =>
    reservation(
      await inspect("volume", plan.volume),
      plan,
      reservationCreatedAt,
    );
  const save = () =>
    fs.writeFileSync(
      path.join(output, "job-state.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          plan,
          imageID,
          containerID,
          reservationCreatedAt,
          buildState,
          containerAttempted,
          runtimeTerminated,
          commands,
          preserveAllOwnedObjects: true,
          buildDaemonWorkAfterCancellationMayBeUnknown:
            buildState === "unknown",
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  const ownedContainer = (state) => {
    assert.equal(state.Config.Labels?.["foundation.ops-age.job"], plan.id);
    assert.equal(
      state.Config.Labels?.["foundation.ops-age.nonce"],
      plan.ownerNonce,
      "container-owner-nonce",
    );
    assert.equal(state.Image, imageID);
    if (containerID) assert.equal(state.Id, containerID, "container-ABA");
    assert.match(state.Id, /^[0-9a-f]{64}$/);
    containerID ??= state.Id;
    return state;
  };
  try {
    const registry = await verifyRegistryManifest(fetch, signal);
    fs.writeFileSync(
      path.join(output, "registry-manifest-proof.json"),
      JSON.stringify(registry, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    const connection = JSON.parse(
      (await run(["context", "inspect", dockerContext])).stdout,
    )[0];
    const endpoint = connection.Endpoints?.docker?.Host;
    assert.ok(
      typeof endpoint === "string" && endpoint.startsWith("unix:///"),
      "only-local-unix-daemon-supported",
    );
    const config = path.join(output, "docker-config");
    fs.mkdirSync(config, { mode: 0o700 });
    fs.writeFileSync(path.join(config, "config.json"), "{}\n", {
      mode: 0o600,
      flag: "wx",
    });
    docker = ["--config", config, "--host", endpoint];
    env = { ...env, HOME: output, DOCKER_CONFIG: config };
    for (const [kind, name] of [
      ["image", plan.imageTag],
      ["container", plan.container],
      ["volume", plan.volume],
    ])
      assert.equal(
        await inspect(kind, name, { missing: true }),
        null,
        "owned-job-name-already-exists",
      );
    // Docker volume create returns an existing volume without error: only its first nonce may proceed.
    await run([
      "volume",
      "create",
      "--driver",
      "local",
      ...plan.labels.flatMap((x) => ["--label", x]),
      plan.volume,
    ]);
    reservationCreatedAt = await verifyReservation();
    save();
    buildState = "unknown";
    save();
    await verifyReservation();
    await run(
      [
        "build",
        "--pull=true",
        "--no-cache",
        "--platform",
        "linux/arm64",
        "--build-arg",
        "EXPECTED_CONTEXT_SHA256=" + plan.contextSHA256,
        ...plan.labels.flatMap((x) => ["--label", x]),
        "--iidfile",
        path.join(output, "image-id.txt"),
        "-t",
        plan.imageTag,
        context,
      ],
      { timeout: 600000 },
    );
    imageID = fs.readFileSync(path.join(output, "image-id.txt"), "utf8").trim();
    assert.match(imageID, /^sha256:[0-9a-f]{64}$/);
    const image = await inspect("image", imageID);
    assert.equal(image.Config.Labels?.["foundation.ops-age.job"], plan.id);
    assert.equal(
      image.Config.Labels?.["foundation.ops-age.nonce"],
      plan.ownerNonce,
    );
    assert.equal(image.Architecture, "arm64");
    buildState = "completed";
    await verifyReservation();
    save();
    containerAttempted = true;
    save();
    const created = await run([
      "create",
      "--name",
      plan.container,
      ...plan.labels.flatMap((x) => ["--label", x]),
      "--read-only",
      "--network",
      "none",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
      "--user",
      "10001:10001",
      "--pids-limit",
      "128",
      "--memory",
      "768m",
      "--cpus",
      "2",
      "--mount",
      "type=volume,source=" + plan.volume + ",target=/private",
      "--env",
      "OPS_AGE_JOB_ID=" + plan.id,
      "--env",
      "OPS_AGE_OWNER_NONCE=" + plan.ownerNonce,
      "--env",
      "OPS_AGE_CONTEXT_SHA256=" + plan.contextSHA256,
      "--entrypoint",
      "node",
      imageID,
      "/build-context/test-entrypoint.mjs",
    ]);
    containerID = created.stdout.trim();
    assert.match(containerID, /^[0-9a-f]{64}$/);
    ownedContainer(await inspect("container", containerID));
    await verifyReservation();
    save();
    await run(["start", "-a", containerID], { timeout: 240000 });
    const state = ownedContainer(await inspect("container", containerID));
    fs.writeFileSync(
      path.join(output, "container-state.json"),
      JSON.stringify(state, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    assert.equal(state.State.Running, false);
    runtimeTerminated = true;
    await run([
      "cp",
      containerID + ":/private/evidence/result.json",
      path.join(output, "result.json"),
    ]);
    fs.chmodSync(path.join(output, "result.json"), 0o600);
    assert.ok(fs.statSync(path.join(output, "result.json")).size <= 65536);
    const result = JSON.parse(
      fs.readFileSync(path.join(output, "result.json"), "utf8"),
    );
    validateEvidence(result, state, plan, imageID, containerID);
    await verifyReservation();
    save();
    return {
      status: "passed",
      job: plan.id,
      ownerNonce: plan.ownerNonce,
      imageID,
      containerID,
      container: plan.container,
      volume: plan.volume,
      contextSHA256: plan.contextSHA256,
      resultFile: path.join(output, "result.json"),
      rawEvidenceRetained: true,
    };
  } catch {
    if (containerAttempted) {
      try {
        const final = await cleanupOwnedContainer(
          {
            inspect: (name, options = {}) =>
              inspect("container", name, { ...options, ignoreSignal: true }),
            run: (args) => run(args, { timeout: 20000, ignoreSignal: true }),
          },
          plan,
          imageID,
          containerID,
        );
        containerID = final.containerID;
        runtimeTerminated = final.runtimeTerminated;
      } catch {
        runtimeTerminated = false;
      }
    }
    save();
    throw Error("image-job-failed-private-evidence-and-owned-objects-retained");
  }
}
function argumentsOf(args) {
  const m = {};
  for (let i = 0; i < args.length; i += 2) {
    assert.ok(
      [
        "--context",
        "--expected-context-sha256",
        "--run-id",
        "--output-private",
        "--docker-context",
      ].includes(args[i]) &&
        args[i + 1] &&
        !m[args[i]],
      "job-arguments",
    );
    m[args[i]] = args[i + 1];
  }
  return {
    context: m["--context"],
    expectedContextSHA256: m["--expected-context-sha256"],
    id: m["--run-id"],
    output: m["--output-private"],
    dockerContext: m["--docker-context"],
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    console.log(
      JSON.stringify(
        await executeJob({
          ...argumentsOf(process.argv.slice(2)),
          signal: controller.signal,
        }),
      ),
    );
  } catch {
    console.error(
      "ops-age-image-ci-failed; inspect private output; no automatic deletion/retry",
    );
    process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
