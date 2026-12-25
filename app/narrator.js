/* Səsli izah (Azərbaycan dili). Səs: brauzerin neyron səsi — Microsoft Edge-də "Microsoft Banu / Babək Online (Natural)
   - Azerbaijani". Paket, açar və server yoxdur; Edge bu səsləri internetdən oxuyur. Səs tapılmasa (Chrome, oflayn)
   mətn ekranda qalır, addımlar adi müddətlə keçir. Parametrlər → "Səsli izah" ilə söndürülür.

   3D əkiz iframe içindədir: brauzer səsi yalnız istifadəçinin klik etdiyi sənəddə icazə verir, ona görə iframe
   mətni ana səhifəyə göndərir (createSpeechClient), ana səhifə oxuyur (attachSpeechHost). */
import { loadSettings } from './settings.js';
import { estimateSpeechMs } from './twin/speech-text.js';

export { estimateSpeechMs };

const PREFERRED_VOICES = [/Banu/i, /Bab[əe]k/i];

export function azerbaijaniVoice() {
  if (!('speechSynthesis' in window)) { return null; }
  const voices = window.speechSynthesis.getVoices().filter((voice) => /^az([-_]|$)/i.test(voice.lang));
  for (const pattern of PREFERRED_VOICES) {
    const voice = voices.find((candidate) => pattern.test(candidate.name));
    if (voice) { return voice; }
  }
  return voices[0] || null;
}

/* Səslər asinxron yüklənir (Edge: ~0,5–2 s) */
export function waitForVoice(timeoutMs = 2500) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) { resolve(null); return; }
    const found = azerbaijaniVoice();
    if (found) { resolve(found); return; }
    const finish = () => { window.speechSynthesis.removeEventListener('voiceschanged', check); resolve(azerbaijaniVoice()); };
    const check = () => { if (azerbaijaniVoice()) { clearTimeout(timer); finish(); } };
    const timer = setTimeout(finish, timeoutMs);
    window.speechSynthesis.addEventListener('voiceschanged', check);
  });
}

/* Cümlələrə bölünür: uzun bir utterance bəzi brauzerlərdə yarıda kəsilir */
export function splitSentences(text) {
  return String(text).split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
}

export function createNarrator() {
  let generation = 0;
  let voicePromise = null;

  function enabled() { return loadSettings().narration !== false && 'speechSynthesis' in window; }

  /* onSentence(index): hər cümlə başlayanda — ekrandakı mətn səslə eyni anda vurğulanır */
  async function speak(text, { onSentence = null } = {}) {
    if (!enabled() || !String(text || '').trim()) { return { spoken: false, reason: 'off' }; }
    const mine = ++generation;
    window.speechSynthesis.cancel();
    voicePromise = voicePromise || waitForVoice();
    const voice = await voicePromise;
    if (!voice) { voicePromise = null; return { spoken: false, reason: 'no-voice' }; }
    const sentences = splitSentences(text);
    for (let index = 0; index < sentences.length; index++) {
      const sentence = sentences[index];
      if (mine !== generation) { return { spoken: false, reason: 'cancelled' }; }
      if (onSentence) { onSentence(index); }
      /* Onlayn səsin ilk çağırışı bəzən "synthesis-failed" verir (bağlantı yenicə qurulur): iki dəfəyə qədər təkrar */
      let result = await speakOne(sentence, voice, mine);
      for (let attempt = 0; result === 'retry' && attempt < 2 && mine === generation; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        result = await speakOne(sentence, voice, mine);
      }
      if (result !== 'ok') { return { spoken: false, reason: mine === generation ? 'error' : 'cancelled' }; }
    }
    return { spoken: mine === generation, reason: 'done' };
  }

  /* 'ok' | 'retry' (səs xətası) | 'stop' (ləğv edildi) */
  function speakOne(sentence, voice, mine) {
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(sentence);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      let finished = false;
      const finish = (outcome) => { if (finished) { return; } finished = true; clearTimeout(timer); resolve(mine === generation ? outcome : 'stop'); };
      /* Ehtiyat: hadisə gəlməsə (şəbəkə kəsilməsi) addım donmasın */
      const timer = setTimeout(() => finish('ok'), estimateSpeechMs(sentence) * 2 + 4000);
      utterance.onend = () => finish('ok');
      utterance.onerror = (event) => finish(event.error === 'interrupted' || event.error === 'canceled' ? 'stop' : 'retry');
      window.speechSynthesis.speak(utterance);
    });
  }

  function cancel() {
    generation += 1;
    if ('speechSynthesis' in window) { window.speechSynthesis.cancel(); }
  }

  return { speak, cancel, enabled };
}

/* Ana səhifədə bir səs: girişin səsi ilə canlı xəbərdarlıq üst-üstə düşməsin */
let mainInstance = null;
export function mainNarrator() { return mainInstance || (mainInstance = createNarrator()); }

/* Ana səhifə: iframe-dən gələn mətni oxuyur və bitəndə xəbər verir */
export function attachSpeechHost(frame, narrator = mainNarrator()) {
  waitForVoice(4000);                       /* səs siyahısını əvvəlcədən yüklə */
  window.addEventListener('message', async (event) => {
    if (!frame.contentWindow || event.source !== frame.contentWindow) { return; }
    const data = event.data || {};
    if (data.type === 'elyaro-speak-cancel') { narrator.cancel(); return; }
    if (data.type !== 'elyaro-speak') { return; }
    const result = await narrator.speak(data.text, { onSentence: (index) => frame.contentWindow.postMessage({ type: 'elyaro-speak-sentence', id: data.id, index }, '*') });
    frame.contentWindow.postMessage({ type: 'elyaro-speak-done', id: data.id, ...result }, '*');
  });
  return narrator;
}

/* 3D əkiz: iframe-dirsə ana səhifəyə göndərir, ayrıca açılıbsa özü oxuyur. speak() → Promise<{spoken}> */
export function createSpeechClient() {
  const embedded = window.parent && window.parent !== window;
  if (!embedded) { return createNarrator(); }
  let nextId = 0;
  const pending = new Map();
  const sentenceListeners = new Map();
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) { return; }
    const data = event.data || {};
    if (data.type === 'elyaro-speak-sentence' && sentenceListeners.has(data.id)) { sentenceListeners.get(data.id)(data.index); return; }
    if (data.type !== 'elyaro-speak-done' || !pending.has(data.id)) { return; }
    pending.get(data.id)({ spoken: Boolean(data.spoken), reason: data.reason });
    pending.delete(data.id);
    sentenceListeners.delete(data.id);
  });
  function speak(text, { onSentence = null } = {}) {
    if (loadSettings().narration === false) { return Promise.resolve({ spoken: false, reason: 'off' }); }
    const id = ++nextId;
    for (const [oldId, resolve] of pending) { resolve({ spoken: false, reason: 'cancelled' }); pending.delete(oldId); sentenceListeners.delete(oldId); }
    return new Promise((resolve) => {
      pending.set(id, resolve);
      if (onSentence) { sentenceListeners.set(id, onSentence); }
      window.parent.postMessage({ type: 'elyaro-speak', id, text }, '*');
    });
  }
  function cancel() {
    for (const [id, resolve] of pending) { resolve({ spoken: false, reason: 'cancelled' }); pending.delete(id); }
    sentenceListeners.clear();
    window.parent.postMessage({ type: 'elyaro-speak-cancel' }, '*');
  }
  return { speak, cancel, enabled: () => loadSettings().narration !== false };
}
