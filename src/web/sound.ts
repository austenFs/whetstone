// Optional sound, synthesized with WebAudio (no audio files). Off by default.

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    return ctx;
  } catch {
    return null;
  }
}

function noiseBurst(ac: AudioContext, at: number, dur: number, freq: number, q: number, gain: number): void {
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

/** Soft whet: three short strokes. */
export function playWhet(strokes = 3): void {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  for (let i = 0; i < strokes; i++) noiseBurst(ac, t + i * 0.28, 0.2, 3200, 0.9, 0.12);
}

/** Dry crack. */
export function playCrack(): void {
  const ac = audio();
  if (!ac) return;
  noiseBurst(ac, ac.currentTime + 0.15, 0.12, 900, 2.5, 0.25);
}
