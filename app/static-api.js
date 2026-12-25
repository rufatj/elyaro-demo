/* Portfolio build: answers the app's /api/... requests in the browser from pre-computed files (folder demo/).
   There is no server. The live monitor (CUSUM) and the shutdown advice are calculated here with the same formulas as the
   Python code; tests/static_api.test.mjs compares them with reference answers of the Python monitor. */
(function (scope) {
  'use strict';

  const pad = (value) => String(value).padStart(2, '0');
  const round = (value, digits) => { const factor = 10 ** digits; return Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor; };
  const plain = (value) => Math.round(value).toFixed(0);

  function createMonitor(table) {
    let state = {}; let activeSince = {}; let excessSince = {};
    const isWorking = (stamp, given) => {
      if (given !== undefined && given !== null) { return Boolean(given); }
      const [year, month, day] = stamp.slice(0, 10).split('-').map(Number);
      const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;      /* Monday = 0, like pandas */
      return !table.weekend_days.includes(weekday);
    };
    function expected(stamp, temperature, given) {
      const working = isWorking(stamp, given);
      const hour = Number(stamp.slice(11, 13));
      const row = table.expected[working ? 'work' : 'off'][hour];
      const bin = Math.floor(temperature / table.width) - Math.round(table.first_bin / table.width);
      return { working, segment: table.segments[working ? 'work' : 'off'][hour], target: row[Math.min(row.length - 1, Math.max(0, bin))] };
    }
    function category(segment, temperature) {
      let found = table.causes[segment][0][1];
      for (const [from, name] of table.causes[segment]) { if (temperature >= from) { found = name; } else { break; } }
      return found;
    }
    function observe(reading) {
      const stamp = reading.timestamp.slice(0, 16);
      const { working, segment, target } = expected(stamp, reading.temperature, reading.is_working_day);
      const deviation = reading.consumption_kwh - target;
      const z = deviation / (table.scales[segment] || 1);
      const people = reading.occupancy;
      const event = !working && people !== undefined && people !== null && table.event_people !== null && people >= table.event_people;
      let cusum = event ? (state[segment] || 0) : Math.max(0, (state[segment] || 0) + z - table.reference_z);
      const alarm = !event && cusum > table.threshold;
      const label = table.day_part_labels[segment];
      const response = {
        timestamp: stamp, segment, day_part: label, consumption_kwh: round(reading.consumption_kwh, 2), target_kwh: round(target, 2),
        deviation_kwh: round(deviation, 2), deviation_z: round(z, 2), cusum: round(Math.min(cusum, table.threshold * 1.5), 2),
        threshold: table.threshold, alarm, event,
      };
      if (event) {
        response.message = `${stamp}: qeyri-iş günü, binada ${plain(people)} nəfər var — tədbir / iclas ehtimalı. ` +
          'Əlavə istehlak israf sayılmır (yoxlayın: tədbir planlaşdırılıb?).';
      }
      if (deviation > 0 && activeSince[segment]) { excessSince[segment] = (excessSince[segment] || 0) + deviation; }
      if (alarm) {
        const name = category(segment, reading.temperature);
        const info = table.categories[name] || table.categories.unknown;
        activeSince[segment] = activeSince[segment] || stamp;
        const hours = table.segments[working ? 'work' : 'off'].filter((item) => item === segment).length;
        const daily = Math.max(0, deviation) * hours;
        Object.assign(response, {
          category: name, category_label: info.label, cause: info.cause, measure: info.measure, active_since: activeSince[segment],
          excess_since_alert_kwh: round(excessSince[segment] || 0, 1), daily_loss_if_ignored_kwh: round(daily, 1),
          daily_loss_if_ignored_azn: round(daily * table.tariff, 2),
          message: `${stamp}: ${label} — istehlak hədəfdən ${deviation.toFixed(1)} kVt·saat yüksəkdir (z=${z.toFixed(1)}). Ehtimal: ${info.label}. Tədbir: ${info.measure}`,
        });
        cusum = 0;
      } else if (z <= 0 && activeSince[segment] && (state[segment] || 0) === 0) {
        delete activeSince[segment]; delete excessSince[segment];
      }
      state[segment] = cusum;
      response.active = Boolean(activeSince[segment]);
      return response;
    }
    return { expected, observe, reset() { state = {}; activeSince = {}; excessSince = {}; } };
  }

  function shutdownAdvice(outdoor, peopleShare, model, workEndHour) {
    const share = Math.min(1, Math.max(0, peopleShare));
    const equilibrium = outdoor + model.base_internal_gain_c + model.people_internal_gain_c * share;
    let mode; let setpoint; let limit; let minutes; let reason;
    if (equilibrium > model.cooling_comfort_max_c) { mode = 'soyutma'; setpoint = model.cooling_setpoint_c; limit = model.cooling_comfort_max_c; }
    else if (equilibrium < model.heating_comfort_min_c) { mode = 'isitmə'; setpoint = model.heating_setpoint_c; limit = model.heating_comfort_min_c; }
    if (!mode) { mode = 'mülayim'; minutes = Math.trunc(model.maximum_early_minutes); reason = 'otaq HVAC-sız da rahat aralıqda qalır'; }
    else {
      const raw = -model.time_constant_h * Math.log((limit - equilibrium) / (setpoint - equilibrium)) * 60;
      minutes = Math.floor(Math.min(model.maximum_early_minutes, Math.max(0, raw)) / 5) * 5;
      reason = `HVAC dayandıqdan ${minutes} dəqiqə sonra otaq ${limit} °C həddinə çatır`;
    }
    const end = workEndHour * 60 - minutes;
    return { minutes, mode, reason, stop_at: pad(Math.floor(end / 60)) + ':' + pad(end % 60) };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { createMonitor, shutdownAdvice }; return; }
  scope.elyaroStatic = { createMonitor, shutdownAdvice };
  if (!scope.document) { return; }

  /* ---------------- requests ---------------- */
  const base = new URL('./demo/', document.currentScript.src);
  const realFetch = scope.fetch.bind(scope);
  const loaded = {};
  const load = (name) => {
    loaded[name] = loaded[name] || realFetch(new URL(name, base)).then((response) => { if (!response.ok) { throw new Error(name); } return response.json(); });
    loaded[name].catch(() => { delete loaded[name]; });
    return loaded[name];
  };
  const answer = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refuse = (text, status = 403) => answer({ detail: text }, status);
  const NO_SERVER = 'Bu, portfolio versiyasıdır: server yoxdur, ona görə öz faylınız burada analiz olunmur. Hazır nəticəyə baxmaq üçün sağdakı «Demo BMS» düyməsini basın.';
  let monitor = null;
  const getMonitor = async () => { monitor = monitor || createMonitor(await load('monitor.json')); return monitor; };

  function fileFor(url) {
    const parts = url.pathname.split('/');
    const last = parts[parts.length - 1];
    if (last === 'export') {
      const query = url.searchParams;
      return { path: `files/export_${query.get('scope')}_${query.get('granularity')}.${query.get('format')}`, name: `elyaro_demo_${query.get('scope')}_${query.get('granularity')}.${query.get('format')}` };
    }
    if (last === 'report' && parts.includes('telegram')) { return { path: 'files/telegram_report.pdf', name: 'elyaro_demo_hesabat.pdf' }; }
    return /\.(csv|xlsx)$/.test(last) ? { path: 'files/' + last, name: last } : null;
  }

  async function handle(url, options) {
    const path = url.pathname.slice(url.pathname.indexOf('/api/') + 4);
    const post = (options.method || 'GET').toUpperCase() === 'POST';
    const body = () => JSON.parse(options.body || '{}');
    if (path === '/defaults') { return answer(await load('defaults.json')); }
    if (path === '/sample' || path === '/latest') { return answer(await load('result.json')); }
    if (path === '/evaluation') { return answer(await load('evaluation.json')); }
    if (path === '/analyze' || path === '/inspect') { return refuse(NO_SERVER, 501); }
    if (path === '/assistant/status') { return answer({ llm_available: false }); }
    if (path.startsWith('/integrations')) {
      if (post) { return refuse('Portfolio versiyasında bildiriş kanalları bağlıdır'); }
      const off = { connected: false, target: null, last_sent_at: null, last_error: null };
      return answer({ available: false, environment_token: false, channels: { email: off, telegram: off, webhook: off } });
    }
    if (path === '/alerts/expected') {
      const request = body(); const result = (await getMonitor()).expected(request.timestamp, Number(request.temperature), request.is_working_day);
      return answer({ timestamp: request.timestamp, segment: result.segment, is_working_day: result.working, target_kwh: round(result.target, 1) });
    }
    if (path === '/alerts/check') {
      const request = body(); const current = await getMonitor();
      if (request.reset) { current.reset(); }
      return answer({ observations: request.readings.map((reading) => current.observe(reading)) });
    }
    if (path.endsWith('/verify')) {
      const finding = url.searchParams.get('finding'); const day = url.searchParams.get('action_date');
      const found = ((await load('verify.json'))[finding] || {})[day];
      return found ? answer(found) : refuse('Bu tarixdən sonra eyni günün hissəsi üçün kifayət qədər data yoxdur', 422);
    }
    if (path.endsWith('/shutdown')) {
      const settings = (await load('result.json')).settings;
      const people = url.searchParams.get('people_share');
      return answer(shutdownAdvice(Number(url.searchParams.get('temperature')), people === null ? 1 : Number(people), settings.thermal_model, Number(settings.working_hours_end)));
    }
    if (path.endsWith('/second-model')) {
      if (post) { return refuse('Portfolio versiyasında ikinci model işə salınmır'); }
      try { return answer(await load('second_model.json')); } catch (error) { return answer({ status: 'none' }); }
    }
    if (path.endsWith('/telegram/demo')) { return answer(await load('telegram.json')); }
    const file = fileFor(url);
    return file ? realFetch(new URL(file.path, base)) : refuse('Tapılmadı', 404);
  }

  scope.fetch = (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, document.baseURI);
    if (url.origin !== location.origin || !url.pathname.includes('/api/')) { return realFetch(input, options); }
    return handle(url, options).catch((error) => refuse('Demo faylı oxunmadı: ' + error.message, 500));
  };

  /* Download links and the PDF preview point at /api/...: open the prepared file instead. */
  document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a[href*="/api/results/"]');
    if (!link) { return; }
    const file = fileFor(new URL(link.href));
    if (file) { link.href = new URL(file.path, base).href; if (link.hasAttribute('download')) { link.download = file.name; } }
  }, true);

  /* Shell only (not inside the 3D frame): a way back to the project page and an optional direct start. */
  if (!document.currentScript.src || scope.top !== scope) { return; }
  document.addEventListener('DOMContentLoaded', () => {
    const nav = document.querySelector('.el-sidebar__nav');
    if (nav) {
      const link = document.createElement('a');
      link.className = 'el-nav-item'; link.href = '../'; link.title = 'Layihə haqqında'; link.style.textDecoration = 'none';
      link.innerHTML = '<svg class="el-nav-item__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6l-6 6 6 6M4 12h16"/></svg><span class="el-nav-item__label">Layihə haqqında</span>';
      nav.append(link);
    }
    if (new URLSearchParams(location.search).get('demo') !== '1') { return; }
    try { sessionStorage.setItem('elyaro-intro-seen', '1'); } catch (error) { /* private mode */ }
    load('defaults.json').then(() => setTimeout(() => { const button = document.getElementById('sample-button'); if (button && !button.disabled) { button.click(); } }, 300)).catch(() => {});
  });
}(typeof window !== 'undefined' ? window : globalThis));
