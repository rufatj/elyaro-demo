/* İnteqrasiya səhifəsi: Email, Telegram və Webhook kartları, qoşulma / izah pəncərəsi və canlı səhifədəki sətir.
   Açarlar yalnız lokal serverə göndərilir (/api/integrations); brauzerdə saxlanılmır və geri qaytarılmır.
   Telegram kartındakı "Demo" real bot olmadan çatın simulyasiyasını açır (telegram-demo.js). */
import { initTelegramDemo, openTelegramDemo } from './telegram-demo.js';

const ICONS = {
  email: '<path d="M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7.5 12 13l8.5-5.5"/>',
  telegram: '<path d="M21 4 3 11.2l5.2 1.9M21 4l-3 15-5.3-3.9M21 4 8.2 13.1m0 0V19l4.5-3.9"/>',
  webhook: '<path d="M9.5 15.5 14.5 8.5M10 6.5l1.4-1.4a4 4 0 0 1 5.6 5.7L15.6 12M8.4 12 7 13.2a4 4 0 0 0 5.6 5.7l1.4-1.4"/>',
};
const icon = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';

const external = (url, label) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';

const CHANNELS = {
  email: {
    name: 'Email',
    description: 'Xəbərdarlıq məktubu poçtunuza gəlir.',
    example: [['Göndərən', 'bina.enerji@gmail.com'], ['App Password', 'abcd efgh ijkl mnop'], ['Bildiriş gəlir', 'muhendis@example.com']],
    fields: [
      { key: 'sender', label: 'Göndərən Gmail ünvanı', type: 'email', sample: 'bina.enerji@gmail.com' },
      { key: 'password', label: 'App Password (16 hərf)', type: 'password', sample: 'abcd efgh ijkl mnop' },
      { key: 'recipient', label: 'Bildiriş hara gəlsin (boşdursa, göndərənə)', type: 'email', sample: 'muhendis@example.com', optional: true },
    ],
    advanced: [
      { key: 'host', label: 'SMTP server', type: 'text', sample: 'smtp.gmail.com', value: 'smtp.gmail.com' },
      { key: 'port', label: 'Port', type: 'number', sample: '587', value: '587' },
    ],
    help: '<ol><li>Google hesabında <b>2 addımlı doğrulama</b> açıq olmalıdır.</li>' +
      '<li>' + external('https://myaccount.google.com/apppasswords', 'App Passwords səhifəsini') + ' açın, ad yazın (məsələn <code>elyaro</code>) və yaradın.</li>' +
      '<li>Verilən 16 hərfli parolu yuxarıdakı xanaya yapışdırın.</li></ol>' +
      '<p>Adi Gmail parolunuzu yazmayın. Parolsuz sınamaq istəsəniz, <b>"Məktub qaralaması aç"</b> düyməsi hazır mətnlə poçt proqramınızı açır (avtomatik göndərmir).</p>',
  },
  telegram: {
    name: 'Telegram',
    description: 'Botunuz telefona anında mesaj yazır.',
    example: [['Bot adı', '@alma_bot'], ['Bot tokeni', '8168859769:AAHx…k3Qz'], ['Chat ID', '987654321']],
    fields: [
      { key: 'token', label: 'Bot tokeni', type: 'password', sample: '8168859769:AA…_numune_token' },
      { key: 'chat_id', label: 'Chat ID', type: 'text', sample: '987654321' },
    ],
    help: '<ol><li>Telegram-da ' + external('https://t.me/BotFather', '@BotFather') + '-i açın.</li>' +
      '<li><code>/newbot</code> yazın, ad və sonu <code>_bot</code> olan istifadəçi adı verin (məsələn <code>alma_bot</code>).</li>' +
      '<li>BotFather-in verdiyi tokeni <b>"Bot tokeni"</b> xanasına yapışdırın.</li>' +
      '<li>Öz botunuzu açıb <b>Start</b> basın.</li>' +
      '<li><b>"Chat ID-ni tap"</b> düyməsini basın — xana özü dolacaq.</li></ol>',
  },
  webhook: {
    name: 'Webhook / API',
    description: 'Xəbərdarlıq JSON kimi istədiyiniz sayta və ya sistemə göndərilir.',
    example: [['Discord', 'https://discord.com/api/webhooks/123/abc…'], ['Öz sisteminiz', 'https://bms.example.com/api/alerts'], ['API açarı', 'sk_numune_7f3a…']],
    fields: [
      { key: 'url', label: 'Webhook URL', type: 'url', sample: 'https://hooks.example.com/elyaro' },
      { key: 'key', label: 'API açarı (tələb olunursa)', type: 'password', sample: 'sk_numune_acar', optional: true },
    ],
    help: '<p>Webhook — başqa xidmətin sizə verdiyi gizli ünvandır; elyaro xəbərdarlığı ora göndərir.</p>' +
      '<ul><li><b>Discord:</b> kanal ayarları → Integrations → Webhooks → Copy Webhook URL.</li>' +
      '<li><b>Slack:</b> "Incoming Webhooks" tətbiqini əlavə edib URL-i kopyalayın.</li>' +
      '<li><b>Make, Zapier, n8n:</b> "Webhook" tipli başlanğıc yaradıb URL-i kopyalayın.</li>' +
      '<li><b>Öz sisteminiz:</b> POST qəbul edən URL; açar yazsanız <code>Authorization: Bearer …</code> başlığında gedir.</li></ul>' +
      '<pre>{ "source": "elyaro", "type": "energy_alert",\n  "text": "…", "simulation": false,\n  "alert": { "timestamp": "…", "consumption_kwh": 0,\n             "target_kwh": 0, "measure": "…" } }</pre>',
  },
};

let integrationStatus = null;
let getResult = () => null;
let lastFocused = null;
let activeRequest = 0;

const byId = (id) => document.getElementById(id);
function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

async function api(path, method = 'GET', body = undefined) {
  const response = await fetch('/api/integrations' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) { throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Sorğu alınmadı'); }
  return payload;
}

export function initIntegrations(resultGetter) {
  getResult = resultGetter;
  initTelegramDemo(resultGetter);
  byId('integration-cards').addEventListener('click', onCardClick);
  byId('integration-modal').addEventListener('click', (event) => {
    if (event.target.id === 'integration-modal' || event.target.closest('[data-close]')) { closeModal(); }
  });
  document.addEventListener('keydown', (event) => {
    if (byId('integration-modal').hidden) { return; }
    if (event.key === 'Escape') { closeModal(); }
    if (event.key === 'Tab') { trapFocus(event); }
  });
  document.addEventListener('elyaro:view', (event) => {
    if (event.detail.view === 'integrations' || event.detail.view === 'alerts') { refreshIntegrations(); }
  });
  refreshIntegrations();
}

export async function refreshIntegrations() {
  try { integrationStatus = await api(''); } catch (error) { integrationStatus = null; }
  renderCards();
  renderLiveBar();
}

/* Canlı axın bildiriş göndərsinmi */
export function notificationsEnabled() {
  const checkbox = byId('stream-notify-toggle');
  return checkbox ? checkbox.checked : true;
}

function connectedNames() {
  return Object.entries(integrationStatus?.channels || {}).filter(([, channel]) => channel.connected).map(([key]) => CHANNELS[key].name);
}

function renderLiveBar() {
  const bar = byId('stream-notify');
  if (!bar) { return; }
  const names = connectedNames();
  const wasChecked = notificationsEnabled();
  const errors = Object.entries(integrationStatus?.channels || {}).filter(([, channel]) => channel.last_error)
    .map(([key, channel]) => CHANNELS[key].name + ': ' + channel.last_error);
  bar.innerHTML = names.length
    ? '<span class="el-chip el-chip--normal">Bildiriş: ' + names.join(', ') + '</span>' +
      '<label class="el-check"><input type="checkbox" id="stream-notify-toggle"' + (wasChecked ? ' checked' : '') + '> Simulyasiyada da göndər</label>'
    : '<span class="el-chip el-chip--waiting">Bildiriş kanalı qoşulmayıb</span>';
  bar.innerHTML += '<button type="button" class="el-int-link" data-goto>İnteqrasiya →</button>' +
    '<button type="button" class="el-int-link" data-telegram-demo>Telegram demo (simulyasiya) →</button>' +
    errors.map((text) => '<p class="el-int-error">' + escapeHtml(text) + '</p>').join('');
  bar.querySelector('[data-goto]').addEventListener('click', () => document.querySelector('.tab[data-view="integrations"]').click());
  bar.querySelector('[data-telegram-demo]').addEventListener('click', openTelegramDemo);
}

function renderCards() {
  const container = byId('integration-cards');
  const summary = byId('integration-summary');
  if (!integrationStatus) {
    summary.textContent = 'Server cavab vermir';
    container.innerHTML = '';
    return;
  }
  const count = connectedNames().length;
  summary.textContent = integrationStatus.available ? count + ' / 3 kanal aktivdir' : 'Onlayn demoda bağlıdır — yalnız lokal işləyir';
  summary.className = 'el-chip ' + (count ? 'el-chip--normal' : 'el-chip--waiting');
  container.innerHTML = Object.entries(CHANNELS).map(([key, channel]) => {
    const state = integrationStatus.channels[key];
    const disabled = integrationStatus.available ? '' : ' disabled';
    return '<article class="el-card el-int-card' + (state.connected ? ' is-connected' : '') + '" data-channel="' + key + '">' +
      '<div class="el-int-card__top"><span class="el-int-icon el-int-icon--' + key + '">' + icon(key) + '</span>' +
      '<button type="button" class="el-int-help" data-action="help" aria-label="' + channel.name + ': necə qoşulur?" title="Necə qoşulur?">?</button></div>' +
      '<h2>' + channel.name + '</h2><p class="el-int-card__text">' + channel.description + '</p>' +
      '<span class="el-chip ' + (state.connected ? 'el-chip--normal' : 'el-chip--archive') + '">' + (state.connected ? 'Aktivdir' : 'Qoşulmayıb') + '</span>' +
      '<p class="el-int-card__target">' + (state.connected ? '<b>' + escapeHtml(state.target) + '</b> qoşuludur' : 'Hələ heç yerə göndərilmir') + '</p>' +
      '<p class="el-int-card__meta">' + (state.last_sent_at ? 'Son göndəriş: ' + escapeHtml(state.last_sent_at) : '&nbsp;') + '</p>' +
      (state.last_error ? '<p class="el-int-error">' + escapeHtml(state.last_error) + '</p>' : '') +
      '<div class="el-int-card__actions">' + (key === 'telegram'
        ? '<button type="button" class="el-button el-button--secondary el-button--compact" data-action="demo" title="Real bot olmadan çatın necə görünəcəyini göstərir">Demo: simulyasiya</button>'
        : '') + (state.connected
        ? '<button type="button" class="el-button el-button--primary el-button--compact" data-action="test">Sınaq göndər</button>' +
          '<button type="button" class="el-button el-button--secondary el-button--compact" data-action="connect">Dəyiş</button>' +
          '<button type="button" class="el-int-link el-int-link--danger" data-action="disconnect">Ayır</button>'
        : '<button type="button" class="el-button el-button--primary" data-action="connect"' + disabled + '>İnteqrasiya et</button>') +
      '</div></article>';
  }).join('');
}

async function onCardClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) { return; }
  const card = button.closest('[data-channel]');
  const key = card.dataset.channel;
  const action = button.dataset.action;
  if (action === 'demo') { openTelegramDemo(); return; }
  if (action === 'connect') { openModal(key, false); }
  if (action === 'help') { openModal(key, true); }
  if (action === 'test') {
    button.disabled = true;
    button.textContent = 'Göndərilir…';
    try { await api('/' + key + '/test', 'POST'); } catch (error) { /* xəta kartda göstərilir */ }
    await refreshIntegrations();
    const fresh = document.querySelector('[data-channel="' + key + '"] [data-action="test"]');
    if (fresh && !integrationStatus.channels[key].last_error) { fresh.textContent = '✓ Göndərildi'; }
  }
  if (action === 'disconnect') {
    if (button.dataset.armed !== 'yes') { button.dataset.armed = 'yes'; button.textContent = 'Bir də basın: ayrılsın'; return; }
    try { await api('/' + key, 'DELETE'); } catch (error) { /* vəziyyət yenidən oxunur */ }
    await refreshIntegrations();
  }
}

function fieldHtml(field) {
  const secret = field.type === 'password';
  return '<label class="el-field">' + field.label +
    '<span class="el-int-input"><input class="el-input" name="' + field.key + '" type="' + field.type + '" placeholder="' + field.sample + '"' +
    ' value="' + (field.value || '') + '" autocomplete="' + (secret ? 'new-password' : 'off') + '" spellcheck="false">' +
    (secret ? '<button type="button" class="el-int-link" data-reveal>Göstər</button>' : '') + '</span></label>';
}

function openModal(key, helpOnly) {
  const channel = CHANNELS[key];
  const modal = byId('integration-modal');
  const panel = byId('integration-panel');
  lastFocused = document.activeElement;
  activeRequest += 1;
  const available = integrationStatus?.available !== false;
  panel.innerHTML = '<header class="el-int-modal__head"><span class="el-int-icon el-int-icon--' + key + '">' + icon(key) + '</span>' +
    '<div><p class="el-int-modal__eyebrow">' + (helpOnly ? 'Necə qoşulur?' : 'İnteqrasiya') + '</p><h2 id="integration-title">' + channel.name + '</h2></div>' +
    '<button type="button" class="day-modal__close" data-close aria-label="Bağla">×</button></header>' +
    (helpOnly
      ? '<div class="el-int-help-body">' + channel.help + '</div>' +
        (available ? '<div class="el-int-modal__actions"><button type="button" class="el-button el-button--primary" data-open-form>İnteqrasiya et</button></div>' : '')
      : '<form id="integration-form" novalidate>' + channel.fields.map(fieldHtml).join('') +
        (channel.advanced ? '<details class="el-int-details"><summary>Server ayarları (Gmail deyilsə)</summary>' + channel.advanced.map(fieldHtml).join('') + '</details>' : '') +
        '<div class="el-int-example"><p><b>Nümunə</b> — belə görünür (bu dəyərlər işlək deyil)</p><dl>' +
        channel.example.map(([label, value]) => '<dt>' + label + '</dt><dd>' + value + '</dd>').join('') + '</dl></div>' +
        '<p class="el-int-message" id="integration-message" role="status"></p>' +
        '<div class="el-int-modal__actions">' +
        (key === 'telegram' ? '<button type="button" class="el-button el-button--secondary" data-discover>Chat ID-ni tap</button>' : '') +
        (key === 'email' ? '<button type="button" class="el-button el-button--secondary" data-mailto>Məktub qaralaması aç</button>' : '') +
        '<button type="submit" class="el-button el-button--primary">Qoş və sınaq göndər</button></div>' +
        '<p class="el-int-note">Açar yalnız bu kompüterdə saxlanılır və ekranda bir daha göstərilmir.</p></form>');

  if (key === 'telegram' && integrationStatus?.environment_token && !helpOnly) {
    panel.querySelector('[name="token"]').placeholder = '.env faylından götürüləcək — boş saxlayın';
  }
  panel.querySelectorAll('[data-reveal]').forEach((button) => button.addEventListener('click', () => {
    const input = button.previousElementSibling;
    input.type = input.type === 'password' ? 'text' : 'password';
    button.textContent = input.type === 'password' ? 'Göstər' : 'Gizlət';
  }));
  panel.querySelector('[data-open-form]')?.addEventListener('click', () => { const origin = lastFocused; openModal(key, false); lastFocused = origin; });
  panel.querySelector('[data-discover]')?.addEventListener('click', discoverChat);
  panel.querySelector('[data-mailto]')?.addEventListener('click', openMailDraft);
  panel.querySelector('#integration-form')?.addEventListener('submit', (event) => { event.preventDefault(); connect(key); });

  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('is-open'));
  (panel.querySelector('input') || panel.querySelector('[data-close]')).focus();
}

function closeModal() {
  const modal = byId('integration-modal');
  activeRequest += 1;
  modal.classList.remove('is-open');
  modal.hidden = true;
  byId('integration-panel').innerHTML = '';
  if (lastFocused && lastFocused.isConnected) { lastFocused.focus(); }
}

function trapFocus(event) {
  const focusable = [...byId('integration-panel').querySelectorAll('button, input, summary, a[href]')].filter((element) => element.offsetParent !== null && !element.disabled);
  if (!focusable.length) { return; }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

function formValues() {
  const values = Object.fromEntries(new FormData(byId('integration-form')).entries());
  if ('port' in values) { values.port = Number(values.port) || 587; }
  return values;
}

function showMessage(text, kind) {
  const message = byId('integration-message');
  message.textContent = text;
  message.className = 'el-int-message' + (kind ? ' is-' + kind : '');
}

async function connect(key) {
  const request = activeRequest;
  const submit = byId('integration-form').querySelector('[type="submit"]');
  submit.disabled = true;
  showMessage('Sınaq mesajı göndərilir…');
  try {
    await api('/' + key, 'POST', formValues());
    await refreshIntegrations();
    if (request !== activeRequest) { return; }
    showMessage('✓ Qoşuldu və sınaq mesajı göndərildi.', 'good');
    setTimeout(() => { if (request === activeRequest) { closeModal(); } }, 1400);
  } catch (error) {
    if (request !== activeRequest) { return; }
    showMessage(error.message, 'bad');
    submit.disabled = false;
  }
}

async function discoverChat() {
  const request = activeRequest;
  showMessage('Axtarılır…');
  try {
    const { chats } = await api('/telegram/discover', 'POST', formValues());
    if (request !== activeRequest) { return; }
    const chat = chats[chats.length - 1];
    byId('integration-form').elements.chat_id.value = chat.chat_id;
    showMessage('✓ Tapıldı: ' + chat.name + (chats.length > 1 ? ' (ən son yazan; ' + chats.length + ' chat var)' : ''), 'good');
  } catch (error) {
    if (request === activeRequest) { showMessage(error.message, 'bad'); }
  }
}

function openMailDraft() {
  const values = formValues();
  const summary = getResult()?.summary;
  const body = 'Elyaro enerji bildirişi\n\n' + (summary
    ? 'Analiz: ' + summary.finding_count + ' tapıntı, artıq istehlak ' + Math.round(summary.total_excess_kwh) + ' kVt·saat (' + Math.round(summary.total_excess_azn) + ' AZN).\nBu ehtimallardır, yerində yoxlanmalıdır.'
    : 'Artıq enerji sərfiyyatı aşkarlananda bildiriş bu ünvana göndəriləcək. (Nümunə mətn)');
  window.location.href = 'mailto:' + encodeURIComponent(values.recipient || values.sender || '') +
    '?subject=' + encodeURIComponent('elyaro: enerji bildirişi') + '&body=' + encodeURIComponent(body);
  showMessage('Poçt proqramında qaralama açılır — göndərməyi özünüz təsdiqləyirsiniz.', 'good');
}
