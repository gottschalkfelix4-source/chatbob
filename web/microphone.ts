/** Browser device identifiers must not enter profile sync, exports or upstream requests. */
const key = (user: string) => "bob.microphone." + user;
export function chosenMicrophone(user: string) {
  try {
    return localStorage.getItem(key(user)) || "";
  } catch {
    return "";
  }
}
export function saveMicrophone(user: string, device: string) {
  if (device) localStorage.setItem(key(user), device);
  else localStorage.removeItem(key(user));
}
export function microphoneConstraints(user: string): MediaStreamConstraints {
  const device = chosenMicrophone(user);
  return {
    audio: {
      deviceId: device ? { exact: device } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  };
}
