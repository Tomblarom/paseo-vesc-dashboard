import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { access, constants, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { minimalChildEnv } from "./child-env";
import { QML_FILE_ENV, resolveSimulationQml } from "./qml-source";
import { startVescBridge, type VescBridge } from "./vesc-bridge";
import {
  PREVIEW_MAX_FRAME_BASE64,
  PREVIEW_MAX_FRAME_PIXELS,
  PREVIEW_MAX_FRAME_SIDE,
  PREVIEW_MAX_MESSAGE,
  PREVIEW_MAX_PORT,
  PREVIEW_MAX_VIEWPORT,
  PREVIEW_MAX_VIEWPORT_PIXELS,
  PREVIEW_MIN_PORT,
  PREVIEW_MIN_VIEWPORT,
  previewFrame,
  previewPointer,
  previewResize,
  previewStart,
  previewStatus,
  previewStop,
  type PreviewMode,
  type PreviewState,
} from "../shared/preview";

export type PreviewStartInput = RpcInput<typeof previewStart>;
export type PreviewStartOutput = RpcOutput<typeof previewStart>;
export type PreviewStopOutput = RpcOutput<typeof previewStop>;
export type PreviewStatusOutput = RpcOutput<typeof previewStatus>;
export type PreviewFrameOutput = RpcOutput<typeof previewFrame>;

export const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
export const DEFAULT_LEASE_MS = 30_000;
export const DEFAULT_GRACEFUL_MS = 2_000;
export const DEFAULT_TERM_MS = 2_000;
export const DEFAULT_KILL_MS = 2_000;

// Largest single stdout line accepted: a max-size frame plus JSON framing.
const MAX_LINE_BYTES = PREVIEW_MAX_FRAME_BASE64 + 4096;
// Limit for the unfinished line carried over to the next read.
const MAX_BUFFER_BYTES = MAX_LINE_BYTES + 64 * 1024;
const MAX_CONTROL_BUFFER = 4096;
const STDERR_TAIL_CHARS = 4096;
const STDERR_HINT_CHARS = 160;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export interface TransportSettings {
  vescDevice: string;
  simulationCheckout: string;
}

export interface PreviewManagerOptions {
  rendererPath: string | (() => Promise<string>);
  readTransportSettings?: () => Promise<TransportSettings>;
  socatPath?: string;
  bridgeListenTimeoutMs?: number;
  startupTimeoutMs?: number;
  leaseMs?: number;
  gracefulMs?: number;
  termMs?: number;
  killMs?: number;
  now?: () => number;
}

interface ActiveSession {
  owner: string;
  mode: PreviewMode;
  port?: number;
  cockpit: boolean;
  cockpitAvailable?: boolean;
  bridge?: VescBridge;
  child: ChildProcessWithoutNullStreams;
  startedAt: string;
  leaseUntil?: number;
  state: Exclude<PreviewState, "idle" | "error">;
  lastJpeg?: string;
  textInputFocused?: boolean;
  viewport?: { width: number; height: number; logicalWidth?: number; logicalHeight?: number };
  lastFrameAt?: string;
  tmpHome: string;
  buffer: string;
  stderrTail: string;
  startupTimer?: ReturnType<typeof setTimeout>;
  leaseTimer?: ReturnType<typeof setTimeout>;
  expectExit: boolean;
}

/**
 * Owns the single renderer child process. At most one preview runs at a time;
 * VESC and Simulator are held under a polling-refreshed lease. Demo runs
 * until explicitly stopped, independently of polling. Shutdown always closes stdin first with bounded
 * SIGTERM/SIGKILL escalation. The plugin itself never opens a network
 * listener: TCP belongs to the renderer child on loopback only.
 */
export class PreviewManager {
  private readonly rendererPath: PreviewManagerOptions["rendererPath"];
  private readonly readTransportSettings: () => Promise<TransportSettings>;
  private readonly socatPath: string | undefined;
  private readonly bridgeListenTimeoutMs: number | undefined;
  private readonly startupTimeoutMs: number;
  private readonly leaseMs: number;
  private readonly gracefulMs: number;
  private readonly termMs: number;
  private readonly killMs: number;
  private readonly now: () => number;
  private session: ActiveSession | undefined;
  private reaping: Promise<void> | undefined;
  private lastError: { message: string; at: string } | undefined;
  private seq = 0;
  private op: Promise<void> = Promise.resolve();

  constructor(options: PreviewManagerOptions) {
    this.rendererPath = options.rendererPath;
    this.readTransportSettings = options.readTransportSettings ?? (async () => ({
      vescDevice: "",
      simulationCheckout: "",
    }));
    this.socatPath = options.socatPath;
    this.bridgeListenTimeoutMs = options.bridgeListenTimeoutMs;
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.gracefulMs = options.gracefulMs ?? DEFAULT_GRACEFUL_MS;
    this.termMs = options.termMs ?? DEFAULT_TERM_MS;
    this.killMs = options.killMs ?? DEFAULT_KILL_MS;
    this.now = options.now ?? Date.now;
  }

  start(input: PreviewStartInput): Promise<PreviewStartOutput> {
    return this.enqueue(async () => {
      await this.reaping;
      if (input.mode === "tcp" && !isValidPort(input.port)) {
        return this.startFailed("unavailable", "Invalid TCP port.", "idle");
      }
      const current = this.session;
      let demoFromDevice = false;
      if (current) {
        if (this.leaseAlive(current)) {
          if (current.owner === input.owner && sameParams(current, input)) {
            return this.startOk(current);
          }
          if (current.owner !== input.owner || current.mode === "demo") {
            return this.startFailed(
              "busy",
              current.mode === "demo" ? "Stop the demo to start another preview." : "Another session already runs this preview.",
              current.state,
            );
          }
          demoFromDevice = input.mode === "demo" && current.mode === "vesc";
          await this.shutdownDetached(current, "restarting with new settings");
        } else {
          await this.shutdownDetached(current, "previous lease expired");
        }
      }
      this.lastError = undefined;

      let rendererPath: string;
      try {
        rendererPath = typeof this.rendererPath === "string" ? this.rendererPath : await this.rendererPath();
      } catch (error) {
        const message = shortError(error);
        this.lastError = { message, at: this.isoNow() };
        return this.startFailed("unavailable", message, "error");
      }
      const runnable = await this.checkRenderer(rendererPath);
      if (!runnable.ok) {
        this.lastError = { message: runnable.message, at: this.isoNow() };
        return this.startFailed("unavailable", runnable.message, "error");
      }

      const tmpHome = await mkdtemp(join(tmpdir(), "paseo-vesc-dashboard-"));
      let transport: { args: string[]; qmlFile?: string; bridge?: VescBridge };
      try {
        transport = await this.resolveTransport(input, tmpHome, demoFromDevice);
      } catch (error) {
        await this.removeTempHome(tmpHome);
        const message = cleanMessage(
          error instanceof Error ? error.message : String(error),
          "Could not start the preview.",
        );
        this.lastError = { message, at: this.isoNow() };
        return this.startFailed("unavailable", message, "error");
      }
      let child: ChildProcessWithoutNullStreams;
      try {
        const env = minimalChildEnv(tmpHome);
        if (transport.qmlFile !== undefined) env[QML_FILE_ENV] = transport.qmlFile;
        child = spawnProcess(rendererPath, transport.args, {
          stdio: "pipe",
          cwd: tmpHome,
          env,
        });
      } catch (error) {
        await transport.bridge?.stop().catch(() => {});
        await this.removeTempHome(tmpHome);
        const message = `Renderer unavailable: ${shortError(error)}.`;
        this.lastError = { message, at: this.isoNow() };
        return this.startFailed("unavailable", message, "error");
      }

      const startedAt = this.isoNow();
      const session: ActiveSession = {
        owner: input.owner,
        mode: input.mode,
        port: input.mode === "tcp" ? input.port : undefined,
        cockpit: input.mode === "tcp" ? false : (input.cockpit ?? false),
        bridge: transport.bridge,
        child,
        startedAt,
        leaseUntil: input.mode === "demo" ? undefined : this.now() + this.leaseMs,
        state: "starting",
        tmpHome,
        buffer: "",
        stderrTail: "",
        expectExit: false,
      };
      this.session = session;
      // Stdin stays open for the whole preview; closing it is the graceful exit.
      child.stdin.on("error", () => {});
      child.stdout.on("error", () => {});
      child.stderr.on("error", () => {});
      child.stdout.on("data", (chunk: Buffer) => this.ingest(session, chunk));
      child.stderr.on("data", (chunk: Buffer) => {
        if (this.session !== session) return;
        session.stderrTail = (session.stderrTail + chunk.toString("utf8")).slice(
          -STDERR_TAIL_CHARS,
        );
      });
      child.on("error", (error: unknown) => {
        const message =
          `Renderer unavailable: failed to start ` +
          `(${(error as NodeJS.ErrnoException)?.code ?? shortError(error)}).`;
        this.failSession(session, message);
      });
      child.on("close", (code, signal) => this.onChildClose(session, code, signal));
      session.startupTimer = this.later(this.startupTimeoutMs, () => {
        void this.enqueue(async () => {
          if (this.session === session && session.state === "starting") {
            const seconds = Math.round(this.startupTimeoutMs / 1000);
            this.failSession(
              session,
              `Renderer startup timed out after ${seconds} seconds with no frame.`,
            );
          }
        });
      });
      this.scheduleLease(session);
      return this.startOk(session);
    });
  }

  stop(owner: string, demo = false): Promise<PreviewStopOutput> {
    return this.enqueue(async () => {
      await this.reaping;
      const current = this.session;
      if (!current) {
        if (this.lastError) {
          this.lastError = undefined;
          return { stopped: true, state: "idle" as const };
        }
        return { stopped: false, state: "idle" as const };
      }
      // The host-wide demo has no lease. Its explicit toggle works even
      // after a full app reload creates a new panel owner.
      if (demo !== (current.mode === "demo")) {
        return {
          stopped: false,
          reason: "busy" as const,
          message: "The preview mode changed. Use its active Stop button.",
          state: current.state,
        };
      }
      if (!demo && current.owner !== owner && this.leaseAlive(current)) {
        return {
          stopped: false,
          reason: "busy" as const,
          message: "Another session owns this preview.",
          state: current.state,
        };
      }
      await this.shutdownDetached(current, "stopped");
      return { stopped: true, state: "idle" as const };
    });
  }

  status(owner?: string): PreviewStatusOutput {
    this.refreshLease(owner);
    const current = this.session;
    if (!current) {
      if (this.lastError) return { state: "error", error: this.lastError.message };
      return { state: "idle" };
    }
    return {
      state: current.state,
      mode: current.mode,
      ...(current.port === undefined ? {} : { port: current.port }),
      ...(owner === current.owner ? { owner } : {}),
      startedAt: current.startedAt,
      ...(current.lastFrameAt === undefined ? {} : { lastFrameAt: current.lastFrameAt }),
      seq: this.seq,
      ...(current.cockpitAvailable === undefined ? {} : { cockpitAvailable: current.cockpitAvailable }),
    };
  }

  frame(owner?: string, afterSeq?: number): PreviewFrameOutput {
    this.refreshLease(owner);
    const current = this.session;
    if (!current) {
      if (this.lastError) {
        return { state: "error", seq: this.seq, fresh: false, error: this.lastError.message };
      }
      return { state: "idle", seq: this.seq, fresh: false };
    }
    const fresh = (afterSeq ?? -1) < this.seq && current.lastJpeg !== undefined;
    return {
      state: current.state,
      seq: this.seq,
      ...(fresh && current.lastJpeg !== undefined ? { jpeg: current.lastJpeg } : {}),
      ...current.viewport,
      ...(owner === current.owner && current.mode !== "demo" &&
        current.textInputFocused !== undefined ? { textInputFocused: current.textInputFocused } : {}),
      fresh,
    };
  }

  pointer({ owner, startedAt, events }: RpcInput<typeof previewPointer>) {
    if (this.session?.mode === "demo") {
      events = events.filter((event) => "x" in event);
      if (events.length === 0) return { accepted: false };
    }
    return this.control(owner, startedAt, { type: "pointer", events });
  }

  resize({ owner, startedAt, width, height, pixelRatio }: RpcInput<typeof previewResize>) {
    return this.control(owner, startedAt, { type: "resize", width, height, pixelRatio });
  }

  private control(owner: string, startedAt: string, event: object): { accepted: boolean } {
    const session = this.session;
    if (
      !session || session.owner !== owner || session.startedAt !== startedAt ||
      session.state !== "running" || !this.leaseAlive(session)
    ) return { accepted: false };

    const input = session.child.stdin;
    if (!input.writable || input.destroyed || input.writableLength >= MAX_CONTROL_BUFFER) {
      return { accepted: false };
    }
    input.write(JSON.stringify(event) + "\n");
    this.refreshLease(owner);
    return { accepted: true };
  }

  dispose(): Promise<void> {
    return this.enqueue(async () => {
      await this.reaping;
      const current = this.session;
      if (current) await this.shutdownDetached(current, "plugin stopping");
      this.lastError = undefined;
    });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.op.then(fn);
    this.op = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private leaseAlive(session: ActiveSession): boolean {
    return session.leaseUntil === undefined || this.now() < session.leaseUntil;
  }

  private refreshLease(owner?: string): void {
    const current = this.session;
    if (!current || current.leaseUntil === undefined || owner !== current.owner) return;
    current.leaseUntil = this.now() + this.leaseMs;
    this.scheduleLease(current);
  }

  private scheduleLease(session: ActiveSession): void {
    if (session.leaseUntil === undefined) return;
    if (session.leaseTimer) clearTimeout(session.leaseTimer);
    const leaseUntil = session.leaseUntil;
    session.leaseTimer = this.later(leaseUntil - this.now(), () => {
      void this.enqueue(async () => {
        if (this.session !== session) return;
        // Timers may fire slightly before the deadline; re-arm instead of
        // leaving a live-looking lease without any pending expiry check.
        if (this.leaseAlive(session)) {
          this.scheduleLease(session);
          return;
        }
        this.lastError = {
          message: "Preview stopped: the client lease expired.",
          at: this.isoNow(),
        };
        await this.shutdownDetached(session, "lease expired");
      });
    });
  }

  private later(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(fn, Math.max(0, ms));
    timer.unref();
    return timer;
  }

  private clearTimers(session: ActiveSession): void {
    if (session.startupTimer) clearTimeout(session.startupTimer);
    if (session.leaseTimer) clearTimeout(session.leaseTimer);
    session.startupTimer = undefined;
    session.leaseTimer = undefined;
  }

  private ingest(session: ActiveSession, chunk: Buffer): void {
    if (this.session !== session) return;
    session.buffer += chunk.toString("utf8");
    let newline = session.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = session.buffer.slice(0, newline);
      session.buffer = session.buffer.slice(newline + 1);
      if (line.length > MAX_LINE_BYTES) {
        this.failSession(session, "Renderer sent an oversized message.");
        return;
      }
      this.handleLine(session, line.trim());
      if (this.session !== session) return;
      newline = session.buffer.indexOf("\n");
    }
    if (session.buffer.length > MAX_BUFFER_BYTES) {
      this.failSession(session, "Renderer sent an oversized message.");
    }
  }

  private handleLine(session: ActiveSession, line: string): void {
    if (line === "") return;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      this.failSession(session, "Renderer sent an invalid message.");
      return;
    }
    if (typeof event !== "object" || event === null) {
      this.failSession(session, "Renderer sent an invalid message.");
      return;
    }
    const type = (event as { type?: unknown }).type;
    if (type === "frame") {
      const jpeg = (event as { jpeg?: unknown }).jpeg;
      if (typeof jpeg !== "string" || jpeg.length === 0) {
        this.failSession(session, "Renderer sent a frame without image data.");
        return;
      }
      if (jpeg.length > PREVIEW_MAX_FRAME_BASE64 || !BASE64_PATTERN.test(jpeg)) {
        this.failSession(session, "Renderer sent an oversized frame.");
        return;
      }
      this.seq += 1;
      session.lastJpeg = jpeg;
      const { width, height, logicalWidth, logicalHeight } = event as {
        width?: unknown; height?: unknown; logicalWidth?: unknown; logicalHeight?: unknown;
      };
      session.viewport = typeof width === "number" && Number.isInteger(width) &&
        width >= PREVIEW_MIN_VIEWPORT && width <= PREVIEW_MAX_FRAME_SIDE &&
        typeof height === "number" && Number.isInteger(height) &&
        height >= PREVIEW_MIN_VIEWPORT && height <= PREVIEW_MAX_FRAME_SIDE &&
        width * height <= PREVIEW_MAX_FRAME_PIXELS ? {
          width, height,
          ...(isViewportSide(logicalWidth) && isViewportSide(logicalHeight) &&
            logicalWidth * logicalHeight <= PREVIEW_MAX_VIEWPORT_PIXELS ? { logicalWidth, logicalHeight } : {}),
        } : undefined;
      const { cockpit } = event as { cockpit?: unknown };
      if (typeof cockpit === "boolean") session.cockpitAvailable = cockpit;
      const { textInputFocused } = event as { textInputFocused?: unknown };
      session.textInputFocused = typeof textInputFocused === "boolean" ? textInputFocused : undefined;
      session.lastFrameAt = this.isoNow();
      if (session.state === "starting") {
        session.state = "running";
        if (session.startupTimer) clearTimeout(session.startupTimer);
        session.startupTimer = undefined;
      }
      return;
    }
    if (type === "error") {
      const raw = (event as { message?: unknown }).message;
      this.failSession(session, cleanMessage(raw, "Renderer reported an error."));
      return;
    }
    // Unknown event types are ignored so newer renderers stay compatible.
  }

  private onChildClose(
    session: ActiveSession,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (this.session !== session) return;
    const expected = session.expectExit;
    this.detach(session);
    if (expected) {
      void this.removeTempHome(session.tmpHome);
      return;
    }
    // An unexpected renderer close owns no other cleanup: chain the bridge
    // stop behind the same reaping promise awaited by start/stop/dispose (as
    // in failSession), so a new start cannot grab the device before the old
    // bridge releases it.
    if (session.bridge) {
      const bridge = session.bridge;
      session.bridge = undefined;
      this.reaping = bridge
        .stop()
        .catch((error: unknown) => {
          console.error("paseo-vesc-dashboard: failed to stop VESC bridge", error);
        })
        .finally(() => {
          this.reaping = undefined;
        });
    }
    const hint = stderrHint(session.stderrTail);
    const ending =
      code !== null ? `exit code ${code}` : signal !== null ? `signal ${signal}` : "exit";
    this.lastError = {
      message: `Renderer disconnected (${ending}).${hint}`,
      at: this.isoNow(),
    };
    void this.removeTempHome(session.tmpHome);
  }

  /**
   * Terminal renderer failure: record the error, detach so no further input is
   * ingested, and reap the child. Detach-first keeps concurrent stops safe.
   */
  private failSession(session: ActiveSession, message: string): void {
    if (this.session !== session) return;
    this.lastError = { message, at: this.isoNow() };
    this.reaping = this.shutdownDetached(session, message).finally(() => {
      this.reaping = undefined;
    });
  }

  /**
   * Resolve the backend source for a start: host settings are re-read every
   * time, so device and checkout changes take effect on the next start. VESC
   * mode brings up a supervised loopback bridge to the host-configured
   * character device. Demo uses that bridge only to download QML when started
   * from VESC. Otherwise Demo and Simulator resolve the QML checkout or use
   * the built-in dashboard. Legacy TCP passes its port straight through.
   */
  private async resolveTransport(
    input: PreviewStartInput,
    tmpHome: string,
    demoFromDevice: boolean,
  ): Promise<{ args: string[]; qmlFile?: string; bridge?: VescBridge }> {
    if (input.mode === "tcp") return { args: ["--tcp-port", String(input.port)] };
    const flags = [];
    if (input.mode === "demo") flags.push("--demo");
    if (input.cockpit) flags.push("--cockpit");
    const settings = await this.readTransportSettings();
    if (input.mode === "vesc" || demoFromDevice) {
      const bridge = await startVescBridge({
        device: settings.vescDevice,
        tmpHome,
        socatPath: this.socatPath,
        listenTimeoutMs: this.bridgeListenTimeoutMs,
        termMs: this.termMs,
        killMs: this.killMs,
        onUnexpectedExit: (message) => {
          const current = this.session;
          // A device demo deliberately closes USB before its first frame.
          // The renderer reports any download failure through its own channel.
          if (current?.bridge === bridge && current.mode !== "demo") this.failSession(current, message);
        },
      });
      return { args: ["--tcp-port", String(bridge.port), ...flags], bridge };
    }
    const qml = await resolveSimulationQml(settings.simulationCheckout);
    if (!qml.ok) throw new Error(qml.message);
    return { args: ["--simulate", ...flags], qmlFile: qml.path };
  }

  private detach(session: ActiveSession): void {
    if (this.session === session) this.session = undefined;
    this.clearTimers(session);
  }

  /**
   * Close stdin for a graceful exit, then escalate SIGTERM/SIGKILL on bounded
   * waits. Detaches the session first so concurrent stops are no-ops. A VESC
   * bridge always stops with its session, after the renderer is reaped.
   */
  private async shutdownDetached(session: ActiveSession, _reason: string): Promise<void> {
    session.expectExit = true;
    this.detach(session);
    try {
      await this.shutdownRenderer(session);
    } finally {
      if (session.bridge) {
        await session.bridge.stop().catch((error: unknown) => {
          console.error("paseo-vesc-dashboard: failed to stop VESC bridge", error);
        });
      }
    }
  }

  private async shutdownRenderer(session: ActiveSession): Promise<void> {
    const { child } = session;
    try {
      child.stdin.end();
    } catch {
      // Already closed; fall through to the bounded signal escalation.
    }
    if (await this.waitForClose(child, this.gracefulMs)) {
      await this.removeTempHome(session.tmpHome);
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    if (await this.waitForClose(child, this.termMs)) {
      await this.removeTempHome(session.tmpHome);
      return;
    }
    try {
      child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
    await this.waitForClose(child, this.killMs);
    await this.removeTempHome(session.tmpHome);
  }

  private waitForClose(
    child: ChildProcessWithoutNullStreams,
    ms: number,
  ): Promise<boolean> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.off("close", onClose);
        resolve(false);
      }, Math.max(0, ms));
      timer.unref();
      const onClose = () => {
        clearTimeout(timer);
        resolve(true);
      };
      child.once("close", onClose);
    });
  }

  private async checkRenderer(rendererPath: string): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await access(rendererPath, constants.X_OK);
      return { ok: true };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      const detail =
        code === "ENOENT"
          ? `executable not found (${rendererPath})`
          : code === "EACCES"
            ? `executable is not runnable (${rendererPath})`
            : `cannot use ${rendererPath} (${shortError(error)})`;
      return { ok: false, message: `Renderer unavailable: ${detail}.` };
    }
  }

  private async removeTempHome(tmpHome: string): Promise<void> {
    try {
      await rm(tmpHome, { recursive: true, force: true });
    } catch (error) {
      console.error(`paseo-vesc-dashboard: failed to remove temp home ${tmpHome}`, error);
    }
  }

  private startOk(session: ActiveSession): PreviewStartOutput {
    return {
      ok: true,
      state: session.state,
      mode: session.mode,
      ...(session.port === undefined ? {} : { port: session.port }),
      owner: session.owner,
      startedAt: session.startedAt,
      ...(session.leaseUntil === undefined ? {} : { leaseUntil: new Date(session.leaseUntil).toISOString() }),
    };
  }

  private startFailed(
    reason: "busy" | "unavailable",
    message: string,
    state: PreviewState,
  ): PreviewStartOutput {
    return { ok: false, reason, message, state };
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString();
  }
}

function sameParams(session: ActiveSession, input: PreviewStartInput): boolean {
  if (session.mode !== input.mode) return false;
  if (input.mode === "tcp") return session.port === input.port;
  return session.cockpit === (input.cockpit ?? false);
}

function isValidPort(port: unknown): port is number {
  return (
    typeof port === "number" &&
    Number.isInteger(port) &&
    port >= PREVIEW_MIN_PORT &&
    port <= PREVIEW_MAX_PORT
  );
}

function isViewportSide(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= PREVIEW_MIN_VIEWPORT && value <= PREVIEW_MAX_VIEWPORT;
}

function cleanMessage(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned === "") return fallback;
  return cleaned.slice(0, PREVIEW_MAX_MESSAGE);
}

function stderrHint(tail: string): string {
  const lines = tail.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const last = lines[lines.length - 1] ?? "";
  if (last === "") return "";
  const hint = last.length > STDERR_HINT_CHARS ? `${last.slice(0, STDERR_HINT_CHARS)}...` : last;
  return ` Last output: ${hint}`;
}

function shortError(error: unknown): string {
  if (error instanceof Error) return cleanMessage(error.message, "unknown error").slice(0, 160);
  return cleanMessage(String(error), "unknown error").slice(0, 160);
}
