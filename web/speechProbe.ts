import type { Obj } from "./api";

export const speechURL = "http://voice:8189/v1";
export const whisperURL = "http://whisper:8189/v1";
export function recognizer(url: unknown) {
  if (url === speechURL) return { id: "vosk-small", name: "Vosk", url };
  if (url === whisperURL) return { id: "whisper-small", name: "Whisper", url };
}

export const samples = {
  de: { voice: "de", text: "Heute ist ein schöner Tag." },
  en: { voice: "en-us", text: "Today is a beautiful day." },
};

export function localSpeech(co: Obj) {
  return (
    !co.meta.personal &&
    !!recognizer(co.meta.url) &&
    co.meta.protocol === "chat" &&
    co.meta.internal === true &&
    co.meta.forwarding === false &&
    co.external === false
  );
}

// Each request is also checked against the live assignment in service_guard.
// Never send synthesized audio to an unrelated or newly assigned service.
export function speechTargets(co: Obj, services: Obj) {
  const engine = recognizer(co.meta.url);
  if (
    !engine ||
    !localSpeech(co) ||
    !co.meta.active ||
    co.canProbe !== true ||
    co.effective?.tts !== engine.url + "/audio/speech" ||
    co.effective?.stt !== engine.url + "/audio/transcriptions"
  )
    return;
  const target = (kind: "stt" | "tts", model: string) => {
    const svc = services[kind];
    if (
      svc?.connection !== co.id ||
      svc.target !== engine.url ||
      svc.rev !== co.rev ||
      svc.external !== false ||
      svc.model !== model
    )
      return;
    return {
      local: true,
      connection: co.id,
      connectionRev: co.rev,
      model,
    };
  };
  const tts = target("tts", "espeak-ng");
  const stt = target("stt", engine.id);
  if (tts && stt) return { tts, stt, engine };
}

export function sameWords(a: string, b: string) {
  const words = (s: string) =>
    s
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ");
  return !!words(a) && words(a) === words(b);
}
