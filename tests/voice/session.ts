import { expect, type Page } from "@playwright/test";
import { login } from "../media/session";

export const real = process.env.CHATBOB_LOCAL_VOICE_TEST === "1";
export const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
export const status = (p: Page) => p.locator(".voiceBox [role=status]");
export const question = (p: Page) => p.getByLabel("Nachricht", { exact: true });
export const details = (p: Page) =>
  p.evaluate(() => {
    const d = (window as any).voiceTest;
    return {
      asked: d.asked,
      tracks: d.tracks.map((t: MediaStreamTrack) => t.readyState),
      plays: d.plays.length,
      pauses: d.pauses.length,
      detected: d.detected,
      stops: d.stops,
      totals: d.totals,
      active: d.tracks.filter(
        (t: MediaStreamTrack) => t.enabled && t.readyState === "live",
      ).length,
    };
  });

export async function setup(p: Page, preview = false, signIn = login) {
  // Replace the entire device interface. No enumeration or capture of real devices.
  // The oscillator is connected only to a virtual MediaStream, never a speaker.
  await p.addInitScript(() => {
    const d = ((window as any).voiceTest = {
      asked: 0,
      tracks: [] as MediaStreamTrack[],
      plays: [] as number[],
      pauses: [] as number[],
      detected: [] as number[],
      stops: [] as number[],
      totals: [] as number[],
      ignoreAbort: false,
      delay: false,
      deny: false,
      echo: true,
    } as any);
    const fetch = window.fetch;
    window.fetch = (url, init) =>
      fetch(
        url,
        d.ignoreAbort && String(url).includes("/api/voice/")
          ? { ...init, signal: undefined }
          : init,
      );
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        enumerateDevices: async () => [
          {
            deviceId: "mock",
            kind: "audioinput",
            label: "Synthetische Testquelle",
          },
        ],
        async getUserMedia(options: MediaStreamConstraints) {
          ++d.asked;
          d.options = options;
          if (
            d.failName ||
            (d.missing && (options.audio as MediaTrackConstraints).deviceId)
          )
            throw new DOMException(
              "Synthetic device problem",
              d.failName || "OverconstrainedError",
            );
          if (d.deny) throw new DOMException("Denied", "NotAllowedError");
          const ctx = new AudioContext(),
            sink = ctx.createMediaStreamDestination(),
            osc = ctx.createOscillator(),
            gain = ctx.createGain();
          const track = sink.stream.getAudioTracks()[0];
          Object.defineProperty(track, "getSettings", {
            value: () => ({ echoCancellation: d.echo }),
          });
          const stop = track.stop.bind(track);
          track.stop = () => {
            stop();
            void ctx.close();
          };
          gain.gain.value = 0;
          osc.connect(gain);
          gain.connect(sink);
          osc.start();
          d.tracks.push(track);
          d.input = gain;
          d.source = ctx;
          d.sink = sink;
          if (d.delay)
            await new Promise<void>((resolve) => {
              d.release = resolve;
            });
          return sink.stream;
        },
      },
    });
    const play = HTMLMediaElement.prototype.play,
      pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.play = function () {
      this.muted = true;
      d.plays.push(performance.now());
      return play.call(this);
    };
    HTMLMediaElement.prototype.pause = function () {
      const playing = !this.paused;
      pause.call(this);
      if (!playing || !this.paused) return;
      const now = performance.now();
      d.pauses.push(now);
      if (d.last && d.begin) {
        d.stops.push(now - d.last);
        d.totals.push(now - d.begin);
        d.last = 0;
        d.begin = 0;
      }
    };
  });
  await p.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname !== "127.0.0.1")
      return route.abort();
    return route.continue();
  });
  if (preview)
    await p.route("**/api/boot", async (route) => {
      const response = await route.fetch(),
        json = await response.json();
      if (json.user) json.user.prefs.voicePreview = true;
      await route.fulfill({ response, json });
    });
  await signIn(p);
}

export async function start(
  p: Page,
  name = "Sprachchat",
  layout: "compact" | "focus" = name === "Sprachchat" ? "focus" : "compact",
) {
  await button(p, name).click();
  await expect(status(p)).toHaveText("Höre zu");
  if (layout === "focus")
    await expect(p.locator(".voiceDialog .focusVoice")).toBeVisible();
  else await expect(p.getByRole("dialog")).toHaveCount(0);
  if (name === "Sprachchat")
    await expect(
      p.locator('.voiceBox .voiceOrb[data-state="listen"]:visible').last(),
    ).toBeVisible();
}

export async function minimize(p: Page) {
  await button(p, "Fokusansicht schließen").click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(p.locator(".voiceBox:not(.focusVoice) .voiceOrb")).toBeVisible();
}

export async function burst(p: Page, ms = 330) {
  await p.evaluate((ms) => {
    const d = (window as any).voiceTest;
    d.begin = performance.now();
    d.input.gain.value = 0.35;
    setTimeout(() => {
      if (d.input) d.input.gain.value = 0;
    }, ms);
  }, ms);
}

export async function realPhrase(p: Page, text: string) {
  await p.evaluate(async (text) => {
    const d = (window as any).voiceTest;
    const sv = (await (await fetch("/api/catalog")).json()).services.tts;
    const r = await fetch("/api/voice/tts", {
      method: "POST",
      headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
      body: JSON.stringify({
        connection: sv.connection,
        connectionRev: sv.rev,
        model: sv.model,
        voice: "de",
        text,
        consent: true,
        local: true,
      }),
    });
    if (!r.ok) throw Error("Local synthesis failed " + r.status);
    const source = d.source.createBufferSource();
    source.buffer = await d.source.decodeAudioData(await r.arrayBuffer());
    source.connect(d.sink);
    source.start();
  }, text);
}
