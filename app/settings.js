/* elyaro parametrləri: effektlər və performans (Plan W1-3). Tək mənbə: localStorage "elyaro-settings".
   Əsas tətbiq (Parametrlər bölməsi) və 3D əkiz (iframe və ya ayrıca səhifə) eyni açarı oxuyur; bir sənəddə
   dəyişiklik "storage" hadisəsi ilə digərinə çatır. UI sinifləri (blur-off, motion-off, effects-off) theme.js-də
   ilk çəkilişdən əvvəl də tətbiq olunur. */

const STORAGE_KEY = 'elyaro-settings';

export const SETTING_DEFINITIONS = [
  { key: 'trees', group: '3d', label: 'Ağaclar və kollar', hint: 'Binadan uzaqda bir neçə statik ağac' },
  { key: 'grass', group: '3d', label: 'Çəmən', hint: 'Yaşıl torpaq və çəmən sahələri (söndürüləndə neytral torpaq)' },
  { key: 'cars', group: '3d', label: 'Avtomobillər', hint: 'Yol kənarındakı maşınlar' },
  { key: 'people', group: '3d', label: 'İnsanlar', hint: 'Datadakı insan sayını göstərən fiqurlar (hərəkətli)' },
  { key: 'shadows', group: '3d', label: 'Kölgələr', hint: 'Günəş kölgələri — ən ağır effektlərdən biri' },
  { key: 'glow', group: '3d', label: 'Parıltı (bloom)', hint: 'İşıqların və aktiv düymələrin parıltısı' },
  { key: 'ambientOcclusion', group: '3d', label: 'Dərinlik kölgəsi (AO)', hint: 'Künclərdə yumşaq kölgə — çox ağırdır' },
  { key: 'stars', group: '3d', label: 'Ulduzlar (gecə)', hint: 'Gecə səmasındakı ulduzlar' },
  { key: 'uiBlur', group: 'ui', label: 'Panel bulanıqlığı', hint: 'Şüşə effekti (backdrop blur)' },
  { key: 'uiMotion', group: 'ui', label: 'Animasiyalar', hint: 'Panel açılması, keçidlər, nəbz effektləri' },
  { key: 'sound', group: 'ui', label: 'Giriş səsləri', hint: 'Qısa girişdə yumşaq səs effektləri (yalnız klikdən sonra)' },
  { key: 'narration', group: 'ui', label: 'Səsli izah (AI səsi)', hint: 'Giriş və təqdimatda mətnləri Azərbaycan dilində oxuyur: Microsoft Edge-in neyron səsi, internet lazımdır' },
];

export const PRESETS = {
  weak: { label: 'Zəif kompüter', values: { trees: false, grass: true, cars: false, people: false, shadows: false, glow: false, ambientOcclusion: false, stars: false, uiBlur: false, uiMotion: false } },
  balanced: { label: 'Balans', values: { trees: true, grass: true, cars: true, people: true, shadows: true, glow: true, ambientOcclusion: false, stars: true, uiBlur: true, uiMotion: true } },
  full: { label: 'Tam', values: { trees: true, grass: true, cars: true, people: true, shadows: true, glow: true, ambientOcclusion: true, stars: true, uiBlur: true, uiMotion: true } },
};

/* sound və narration hazır dəstlərə daxil deyil: dəst seçimi səsi dəyişmir */
const DEFAULTS = { ...PRESETS.balanced.values, sound: true, narration: true, preset: 'balanced', autoWeakApplied: false };
const listeners = new Set();

export function loadSettings() {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}) }; } catch (error) { return { ...DEFAULTS }; }
}

function matchingPreset(settings) {
  return Object.entries(PRESETS).find(([, preset]) => Object.entries(preset.values).every(([key, value]) => settings[key] === value))?.[0] || 'custom';
}

export function saveSettings(changes) {
  const settings = { ...loadSettings(), ...changes };
  settings.preset = matchingPreset(settings);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (error) { /* yaddaş əlçatan deyil */ }
  applyDocumentClasses(settings);
  listeners.forEach((listener) => listener(settings));
  return settings;
}

export function applyPreset(name, extra = {}) { return saveSettings({ ...PRESETS[name].values, ...extra }); }

export function onSettingsChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }

window.addEventListener('storage', (event) => {
  if (event.key !== STORAGE_KEY) { return; }
  const settings = loadSettings();
  applyDocumentClasses(settings);
  listeners.forEach((listener) => listener(settings));
});

export function applyDocumentClasses(settings) {
  const root = document.documentElement;
  root.classList.toggle('blur-off', !settings.uiBlur);
  root.classList.toggle('motion-off', !settings.uiMotion);
  root.classList.toggle('effects-off', !settings.glow);
}

/* Parametrlər panelini (açar düymələr + hazır dəstlər) verilən konteynerə çəkir; vəziyyət dəyişəndə yenilənir */
export function renderSettingsPanel(container, { compact = false } = {}) {
  const draw = (settings) => {
    const toggles = (group) => SETTING_DEFINITIONS.filter((definition) => definition.group === group).map((definition) => `
      <label class="el-setting">
        <span class="el-setting__text"><b>${definition.label}</b>${compact ? '' : `<small>${definition.hint}</small>`}</span>
        <span class="el-toggle"><input type="checkbox" data-setting="${definition.key}" ${settings[definition.key] ? 'checked' : ''}><span class="el-toggle__track"></span></span>
      </label>`).join('');
    container.innerHTML = `
      <div class="el-preset-row" role="group" aria-label="Hazır dəstlər">
        ${Object.entries(PRESETS).map(([name, preset]) => `<button type="button" class="el-preset${settings.preset === name ? ' on' : ''}" data-preset="${name}" aria-pressed="${settings.preset === name}">${preset.label}</button>`).join('')}
      </div>
      ${settings.preset === 'custom' ? '<p class="el-setting__note">Fərdi seçim</p>' : ''}
      <h4 class="el-setting__group">3D səhnə</h4>${toggles('3d')}
      <h4 class="el-setting__group">İnterfeys</h4>${toggles('ui')}`;
  };
  container.addEventListener('change', (event) => {
    const input = event.target.closest('input[data-setting]');
    if (input) { saveSettings({ [input.dataset.setting]: input.checked }); }
  });
  container.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-preset]');
    if (button) { applyPreset(button.dataset.preset); }
  });
  draw(loadSettings());
  onSettingsChange(draw);
}
