/* Girişin yumşaq səsləri (Plan W1-10): WebAudio ilə yaradılır — fayl yoxdur, paket yoxdur.
   Brauzer qaydası: səs yalnız istifadəçi səhifədə klik etdikdən sonra; Parametrlər → "Giriş səsləri" ilə söndürülür. */
import { loadSettings } from './settings.js';

let audioContext = null;

function context() {
  if (!loadSettings().sound) { return null; }
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) { return null; }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) { return null; }
  if (!audioContext) { audioContext = new AudioContextClass(); }
  if (audioContext.state === 'suspended') { audioContext.resume().catch(() => {}); }
  return audioContext;
}

function tone(audio, frequency, startOffset, duration, peak = 0.05) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const start = audio.currentTime + startOffset;
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.05);
}

/* kind: 'start' | 'finding' | 'end' */
export function playIntroSound(kind) {
  const audio = context();
  if (!audio) { return false; }
  if (kind === 'start') { tone(audio, 523.25, 0, 0.5); tone(audio, 783.99, 0.14, 0.6); }
  else if (kind === 'finding') { tone(audio, 659.25, 0, 0.35, 0.04); }
  else if (kind === 'end') { tone(audio, 783.99, 0, 0.45); tone(audio, 523.25, 0.16, 0.7); }
  return true;
}
