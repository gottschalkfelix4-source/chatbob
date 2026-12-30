import { describe, expect, it } from "vitest";
import {
  localSpeech,
  speechURL,
  whisperURL,
  speechTargets,
  sameWords,
} from "./speechProbe";

const co = {
  id: "docker",
  rev: 5,
  external: false,
  canProbe: true,
  meta: {
    url: speechURL,
    protocol: "chat",
    internal: true,
    forwarding: false,
    active: true,
  },
  effective: {
    stt: speechURL + "/audio/transcriptions",
    tts: speechURL + "/audio/speech",
  },
};
const defaults = {
  connection: "docker",
  rev: 5,
  external: false,
  target: speechURL,
};
const both = {
  stt: { ...defaults, model: "vosk-small" },
  tts: { ...defaults, model: "espeak-ng" },
};

describe("Bundled speech check", () => {
  it("binds both calls to the selected revision without a chat or external consent", () => {
    expect(speechTargets(co, both)).toEqual({
      engine: { name: "Vosk", url: speechURL, id: "vosk-small" },
      tts: {
        local: true,
        connection: "docker",
        connectionRev: 5,
        model: "espeak-ng",
      },
      stt: {
        local: true,
        connection: "docker",
        connectionRev: 5,
        model: "vosk-small",
      },
    });
  });
  it("only sends the Whisper sample to the exact approved Whisper service pair", () => {
    const connection = {
      ...co,
      meta: { ...co.meta, url: whisperURL },
      effective: {
        stt: whisperURL + "/audio/transcriptions",
        tts: whisperURL + "/audio/speech",
      },
    };
    const services = {
      stt: { ...both.stt, model: "whisper-small", target: whisperURL },
      tts: { ...both.tts, target: whisperURL },
    };
    expect(speechTargets(connection, services)).toMatchObject({
      engine: { name: "Whisper", url: whisperURL, id: "whisper-small" },
      stt: { local: true, model: "whisper-small", connectionRev: 5 },
      tts: { local: true, model: "espeak-ng", connectionRev: 5 },
    });
    expect(speechTargets(connection, both)).toBeUndefined();
    expect(speechTargets(co, services)).toBeUndefined();
    expect(
      speechTargets(connection, { ...services, tts: both.tts }),
    ).toBeUndefined();
    expect(
      speechTargets(connection, {
        ...services,
        stt: { ...services.stt, model: "vosk-small" },
      }),
    ).toBeUndefined();
    expect(
      speechTargets({ ...connection, effective: co.effective }, services),
    ).toBeUndefined();
  });
  it.each([
    { rev: 6 },
    { external: true },
    { connection: "other" },
    { target: "http://other" },
    { model: "chat" },
  ])("refuses a different service %j", (change) => {
    for (const kind of ["stt", "tts"] as const) {
      expect(
        speechTargets(co, { ...both, [kind]: { ...both[kind], ...change } }),
      ).toBeUndefined();
      expect(speechTargets(co, { ...both, [kind]: undefined })).toBeUndefined();
    }
  });
  it.each([
    { internal: false },
    { forwarding: true },
    { personal: true },
    { protocol: "other" },
    { url: speechURL + ".example" },
  ])("recognizes only the bundled endpoint %j", (meta) => {
    const candidate = { ...co, meta: { ...co.meta, ...meta } };
    expect(localSpeech(candidate)).toBe(false);
    expect(speechTargets(candidate, both)).toBeUndefined();
  });
  it("requires the normal local routes and both permissions", () => {
    for (const variation of [
      { external: true },
      { canProbe: false },
      { meta: { ...co.meta, active: false } },
      { effective: { ...co.effective, tts: speechURL + "/other" } },
    ]) {
      expect(speechTargets({ ...co, ...variation }, both)).toBeUndefined();
    }
  });
  it("normalizes punctuation and casing but flags missing words, number changes and empty transcripts", () => {
    expect(sameWords("Schöner Tag!", "scho\u0308ner TAG")).toBe(true);
    expect(sameWords("Today is a beautiful day.", "today is a day")).toBe(
      false,
    );
    expect(sameWords("Heute 4", "Heute 5")).toBe(false);
    expect(sameWords("a", "")).toBe(false);
    expect(sameWords("", "")).toBe(false);
  });
});
