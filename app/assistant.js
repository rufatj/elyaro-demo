/* elyaro AI köməkçi (Plan W1-9, §4.4).
   Əsas: deterministik, kontekstə bağlı cavablar (oflayn, açarsız, public Space-də təhlükəsiz). Rəqəmlər yalnız analiz
   nəticəsindən götürülür: ay, tarix, fəsil, tapıntı kodu (T03), xərc, səbəb, tədbir. Azərbaycan hərfləri olmadan yazılan
   suallar da tanınır. LLM: server lokal noutbukda GROQ_API_KEY (və ya ANTHROPIC_API_KEY) ilə işləyirsə cavab LLM-dən gəlir,
   dəqiq rəqəmlər üçün oflayn hesab da ona verilir; açar brauzerə heç vaxt gəlmir, xəta olanda oflayn cavab göstərilir.
   Kontekst: aktiv bölmə (elyaro:view), seçilmiş tapıntı, təqvimdə açılan gün (elyaro:day), 3D-də seçilən otaq,
   əsas KPI-lar. Söhbət sessionStorage-da, LLM açıq/bağlı seçimi localStorage-da qalır. */
import { formatNumber, escapeHtml } from './twin/story.js';

const STORAGE_KEY = 'elyaro-assistant';
const LLM_PREFERENCE_KEY = 'elyaro-assistant-llm';
const PROVIDER_NAMES = { groq: 'Groq AI', claude: 'Claude (lokal)' };
const STARTERS = ['Bu bölmədə nə edə bilərəm?', 'İyun ayında nə qədər xərc olub?', 'Ən böyük israf hansıdır?', 'İllik artıq enerji xərci neçə manatdır?'];
const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
const MONTH_STEMS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];
const MONTH_SUFFIX = '(?:in|un|nin|nun|i|u|ni|nu|da|de|dan|den|daki|deki|a|e|ya|ye)?';
const SEASONS = [
  { name: 'Qış (dekabr, yanvar, fevral)', pattern: /\bqis(da|in|de)?\b/, months: [12, 1, 2] },
  { name: 'Yaz (mart–may)', pattern: /\byaz(da|in)\b|\byaz fesl/, months: [3, 4, 5] },
  { name: 'Yay (iyun–avqust)', pattern: /\byay(da|in)?\b/, months: [6, 7, 8] },
  { name: 'Payız (sentyabr–noyabr)', pattern: /\bpayiz(da|in)?\b/, months: [9, 10, 11] },
];
const FALLBACK = 'Bunu tam başa düşmədim. Məsələn soruşun: "iyunda nə qədər xərc olub?", "iyun və iyulu müqayisə et", "27.06 tarixində nə olub?", "T03 niyə yaranıb?", "ən böyük israf", "illik artıq xərc", "hansı mərtəbə".';
const VIEW_NAMES = {
  upload: 'Data', overview: 'İdarəetmə paneli', building: '3D Model', calendar: 'Təqvim', alerts: 'Canlı xəbərdarlıq',
  results: 'Tapıntılar', charts: 'Analitika', settings: 'Parametrlər', example: 'Nümunə rəqəmsal əkiz',
};
const VIEW_HELP = {
  upload: 'Burada binanın saatlıq istehlak faylını (Excel və ya CSV) yükləyirsiniz: "Fayl seç" və ya faylı sürüşdürüb buraxın. İstəsəniz "+ Başqa data əlavə et" ilə avadanlıq faylı və əl ilə qeydlər (məs. mətbəx çilleri, kW və saat) əlavə edin, sonra "Analiz et". Həddlər və tarif "Ətraflı parametrlər"dədir.',
  overview: 'İdarəetmə paneli bütün nəticənin xülasəsidir: ümumi istehlak, artıq (israf) enerji, illik artıq xərc və CO₂, aylıq faktiki və normal qrafik, səmərəlilik faizi və ən vacib tövsiyə. Tövsiyə kartındakı ox sizi həmin tapıntıya aparır.',
  building: '3D Modeldə binanı sol düymə ilə fırladın, sağ düymə ilə sürüşdürün, təkərlə kursora doğru yaxınlaşdırın, iki kliklə mərtəbəyə fokuslanın. Sağdakı siyahıdan mərtəbə seçin: paneldə enerji payı (simulyasiya) və insan sayı görünür. Cihazın üzərinə gəlin — nömrəsi və adı çıxır.',
  calendar: 'Təqvimdə hər gün bir xanadır. Qırmızı günlər israf dövrünə düşür, xanadakı "+%" normadan artıq hissədir. Günün üzərinə gəlin — qısa məlumat; klikləyin — saatlıq qrafik, səbəb, məbləğ və şübhəli sistemlər açılır.',
  alerts: 'Canlı xəbərdarlıq ilin saatlarını real vaxt kimi oynadır və israf başlayanda siqnalın nə vaxt veriləcəyini göstərir. Buradan xəbərdarlıq sisteminin nə qədər itkinin qarşısını alacağını görürsünüz.',
  results: 'Tapıntılarda hər israf dövrü bir sətirdir: tarixlər, artıq kVt·saat (±95%), ehtimal olunan səbəb, əminlik və baza ssenarisi qənaəti. Sətrə klikləyin — sübut, avadanlıq yoxlaması və tədbir açılır. "İxrac et" ilə saatlıq, günlük və ya həftəlik faylı yükləyin.',
  charts: 'Analitikada günlük faktiki və normal istehlak qrafikləri var. Tapıntıya klikləyin — həmin dövrün saatlıq detalı açılır.',
  settings: 'Parametrlərdə zəif kompüter üçün effektləri (kölgə, parıltı, ağaclar, insanlar, animasiya, bulanıqlıq) ayrıca söndürə və ya hazır profil seçə bilərsiniz. Seçim yadda qalır və 3D binaya dərhal tətbiq olunur.',
  example: 'Bu, nümunə rəqəmsal əkiz ekranıdır (simulyasiya): binanın BMS-i qoşulsa hər otaq, hər cihaz və hər 15 dəqiqə görünür. Mərtəbə seçin, otağa və ya cihaza klikləyin; Tapıntılar tabında hansı cihazın niyə artıq işlədiyi, sübut qrafiki və tövsiyə var.',
};
const VIEW_MORE = {
  upload: 'Analizdən sonra İdarəetmə paneli açılır. Ətraflı: Tapıntılar (hər dövrün sübutu), Təqvim (gün-gün) və 3D Model (harada).',
  overview: 'Ətraflı üçün: Tapıntılar — hər dövrün sübutu və tədbiri; Təqvim — hansı günlər; 3D Model — binanın harasında; Analitika — saatlıq qrafik.',
  building: 'Mərtəbəni seçin və paneldə "Mərtəbələr israf payına görə" bölməsini açın. Səbəb və tədbir üçün Tapıntılar, günlər üçün Təqvim.',
  calendar: 'Günə klikləyin — pəncərədə saatlıq qrafik və tapıntı var. Tapıntının tam sübutu Tapıntılar bölməsindədir; faylı "İxrac et" ilə yükləyə bilərsiniz.',
  alerts: 'Hər tapıntının xəbərdarlıq nəticəsi Tapıntılar cədvəlində, sətri açanda "Xəbərdarlıq sistemi" bölməsindədir.',
  results: 'Sətri açın: sübut, avadanlıq yoxlaması, tədbir və "Qrafikdə göstər" / "3D binada göstər" düymələri var.',
  charts: 'Səbəb və tədbir Tapıntılar bölməsindədir; günlər Təqvimdə.',
  settings: 'Effektlərin 3D-yə təsirini 3D Model bölməsində FPS sayğacında görürsünüz.',
  example: 'Real datanın analizi (İdarəetmə paneli, Tapıntılar, 3D Model) bu nümunədən ayrıdır: nümunə ekranındakı rəqəmlər simulyasiyadır.',
};

let getAppState = () => ({});
let context = { view: 'upload', day: null, room: null };
let history = [];
let memory = { findingId: null };
let llm = { available: false, enabled: false, provider: 'groq' };
let busy = false;

/* ---------- vəziyyət ---------- */
function loadHistory() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && Array.isArray(saved.history)) { history = saved.history.slice(-40); memory = saved.memory || memory; }
  } catch (error) { history = []; }
}
function saveHistory() {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ history: history.slice(-40), memory })); } catch (error) { /* keç */ }
}
function result() { return getAppState().result || null; }
function findingsByExcess() { return [...((result() && result().findings) || [])].sort((first, second) => second.excess_kwh - first.excess_kwh); }
function findingById(identifier) { return ((result() && result().findings) || []).find((finding) => finding.identifier === identifier) || null; }
function currentFinding() {
  return findingById(memory.findingId) || findingById(getAppState().selectedFindingId) || (context.day && context.day.findingIds && findingById(context.day.findingIds[0])) || null;
}

/* Testlər və app.js üçün: vəziyyət mənbəyini və konteksti təyin edir. */
export function configureAssistant({ getState, view, day, resetMemory } = {}) {
  if (getState) { getAppState = getState; }
  if (view) { context.view = view; }
  if (day !== undefined) { context.day = day; }
  if (resetMemory) { memory = { findingId: null }; }
}

/* ---------- deterministik cavablar ---------- */
/* Azərbaycan sıra sayı şəkilçisi: 1-ci, 3-cü, 6-cı, 9-cu, 10-cu, 12-ci ... */
export function ordinal(number) {
  const lastDigit = number % 10;
  const suffix = number % 100 === 0 ? 'cü' : number % 10 === 0 ? (number % 100 === 10 || number % 100 === 30 ? 'cu' : number % 100 === 20 || number % 100 === 50 ? 'ci' : number % 100 === 40 || number % 100 === 60 || number % 100 === 90 ? 'cı' : 'ci')
    : ({ 1: 'ci', 2: 'ci', 3: 'cü', 4: 'cü', 5: 'ci', 6: 'cı', 7: 'ci', 8: 'ci', 9: 'cu' })[lastDigit];
  return `${number}-${suffix}`;
}
/* "xərc" = "xerc", "İyun" = "iyun": Azərbaycan hərfləri olmadan yazılan sual da tanınsın */
const FOLDED = { ə: 'e', ı: 'i', ö: 'o', ü: 'u', ğ: 'g', ş: 's', ç: 'c', '₂': '2' };
export function fold(text) {
  return String(text).toLocaleLowerCase('az').replace(/[əıöüğşç₂]/g, (letter) => FOLDED[letter])
    .replace(/[?!,;:«»"'’()]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}

function needsData() { return 'Hələ analiz yoxdur. Data bölməsində saatlıq istehlak faylını yükləyin və "Analiz et" düyməsini basın — sonra rəqəmlərlə cavab verə bilərəm.'; }
const savingWhen = () => (result()?.summary?.saving_basis === 'data dövrü' ? 'data dövrü üzrə' : 'ildə');
function periodText(summary) { return `${summary.period_start.slice(0, 10)} – ${summary.period_end.slice(0, 10)}`; }

function describeFinding(finding, prefix) {
  memory.findingId = finding.identifier;
  const saving = Math.round(finding.annual_saving_azn || 0) > 0 ? `, baza ssenarisində ${savingWhen()} ${formatNumber(finding.annual_saving_azn)} AZN qənaət` : '';
  return `${prefix}${finding.identifier} · ${finding.category_label}: ${finding.start_date} – ${finding.end_date}, ${finding.hours_text || finding.day_part || ''}. Artıq ${formatNumber(finding.excess_kwh)} kVt·saat (±${formatNumber(finding.uncertainty_kwh_95 || 0)})${saving}. Səbəbini və ya tədbirini soruşa bilərsiniz.`;
}
function causeText(finding) { return `${finding.identifier} üçün ehtimal olunan səbəb (fərziyyə — ümumi sayğac avadanlığı təsdiqləmir, yerində yoxlanılmalıdır): ${finding.cause}`; }
function measureText(finding) { return `${finding.identifier} üçün tədbir: ${finding.measure} Qənaət (baza ssenarisi): ${savingWhen()} ${formatNumber(finding.annual_saving_kwh)} kVt·saat / ${formatNumber(finding.annual_saving_azn)} AZN (effektivlik fərziyyəsi ${Math.round((finding.prevention_efficacy || 0) * 100)}%).`; }

/* ---------- dövr hesabları (gündəlik sıradan) ---------- */
const tariffOf = (summary) => summary.tariff_azn_per_kwh || 0;
function periodStats(months) {
  const daily = result() && result().daily;
  if (!daily || !Array.isArray(daily.date)) { return null; }
  const indices = [];
  daily.date.forEach((date, index) => { if (months.includes(Number(String(date).slice(5, 7)))) { indices.push(index); } });
  if (!indices.length) { return null; }
  const sum = (key) => indices.reduce((total, index) => total + (Number(daily[key] && daily[key][index]) || 0), 0);
  return {
    days: indices.length, actual: sum('actual'), excess: sum('excess_kwh'),
    temperature: daily.avg_temp_c ? sum('avg_temp_c') / indices.length : null,
    excessDays: indices.filter((index) => (daily.excess_kwh && daily.excess_kwh[index]) > 0).length,
    findingIds: [...new Set(indices.flatMap((index) => (daily.finding_ids && daily.finding_ids[index]) || []))],
  };
}
function monthsInData() {
  const daily = result() && result().daily;
  return daily && daily.date ? [...new Set(daily.date.map((date) => Number(String(date).slice(5, 7))))] : [];
}
const energyAndMoney = (kwh, summary) => `${formatNumber(kwh)} kVt·saat ≈ ${formatNumber(kwh * tariffOf(summary))} AZN`;

function periodAnswer(label, months, text) {
  const summary = result().summary;
  const stats = periodStats(months);
  if (!stats) { return `${label} üçün datada gün yoxdur. Data dövrü: ${periodText(summary)}.`; }
  const parts = [`${label}: ümumi istehlak ${energyAndMoney(stats.actual, summary)} (tarif ${formatNumber(tariffOf(summary), 3)} AZN/kVt·saat).`];
  parts.push(stats.excess > 0 ? `Bundan israf (normadan artıq) ${energyAndMoney(stats.excess, summary)}, ${stats.excessDays} gündə.` : 'Bu dövrdə israf tapıntısı yoxdur.');
  const all = periodStats(monthsInData());
  if (months.length === 1 && all && monthsInData().length > 1) {
    const average = all.actual / monthsInData().length;
    const difference = 100 * (stats.actual - average) / average;
    parts.push(`Aylıq orta ilə müqayisədə ${difference >= 0 ? '+' : '−'}${formatNumber(Math.abs(difference))}%.`);
  }
  if (stats.temperature !== null) { parts.push(`Orta temperatur ${formatNumber(stats.temperature, 1)} °C.`); }
  const found = stats.findingIds.map(findingById).filter(Boolean).sort((first, second) => second.excess_kwh - first.excess_kwh);
  if (found.length) {
    parts.push(`Tapıntılar: ${found.map((finding) => `${finding.identifier} (${finding.category_label}, ${finding.start_date} – ${finding.end_date})`).join('; ')}.`);
    memory.findingId = found[0].identifier;
    if (/niye|sebeb|neden/.test(text)) { parts.push(causeText(found[0])); }
    if (/ne etmek|ne edek|tedbir|azalt|tovsiye/.test(text)) { parts.push(measureText(found[0])); }
  }
  return parts.join(' ');
}
function compareAnswer(months) {
  const summary = result().summary;
  const rows = months.map((month) => ({ month, stats: periodStats([month]) })).filter((row) => row.stats);
  if (rows.length < 2) { return null; }
  const lines = rows.map(({ month, stats }) => `${MONTH_NAMES[month - 1]}: ${energyAndMoney(stats.actual, summary)}, israf ${formatNumber(stats.excess)} kVt·saat`);
  const ordered = rows.slice().sort((first, second) => second.stats.actual - first.stats.actual);
  const high = ordered[0];
  const low = ordered[ordered.length - 1];
  return `${lines.join('. ')}. Ən çox ${MONTH_NAMES[high.month - 1]} ayında sərf olunub: ${MONTH_NAMES[low.month - 1]} ayından ${energyAndMoney(high.stats.actual - low.stats.actual, summary)} artıq.`;
}
function rankAnswer(text) {
  const summary = result().summary;
  const byWaste = /israf|artiq|itki/.test(text);
  const smallest = /en az|en asagi|en kicik/.test(text);
  const rows = monthsInData().map((month) => ({ month, stats: periodStats([month]) }))
    .sort((first, second) => (byWaste ? second.stats.excess - first.stats.excess : second.stats.actual - first.stats.actual));
  if (!rows.length) { return null; }
  if (smallest) { rows.reverse(); }
  const top = rows.slice(0, 3).map(({ month, stats }, index) => `${index + 1}) ${MONTH_NAMES[month - 1]} — ${energyAndMoney(byWaste ? stats.excess : stats.actual, summary)}`);
  return `${byWaste ? 'İsrafa' : 'İstehlaka'} görə ən ${smallest ? 'az' : 'çox'} olan aylar: ${top.join('; ')}.`;
}
function totalAnswer(summary) {
  const cost = summary.total_cost_azn || summary.total_consumption_kwh * tariffOf(summary);
  return `${periodText(summary)} dövründə ümumi istehlak ${formatNumber(summary.total_consumption_kwh)} kVt·saat ≈ ${formatNumber(cost)} AZN. Bundan israf (normadan artıq) ${formatNumber(summary.total_excess_kwh)} kVt·saat ≈ ${formatNumber(summary.total_excess_azn)} AZN (${formatNumber(summary.excess_share_of_consumption * 100, 1)}%). Ay üzrə də soruşa bilərsiniz.`;
}
function findMonths(text) {
  const found = [];
  MONTH_STEMS.forEach((stem, index) => {
    const match = new RegExp(`\\b${stem}${MONTH_SUFFIX}\\b`).exec(text);
    if (match) { found.push({ month: index + 1, at: match.index }); }
  });
  const numbered = /\b(1[0-2]|[1-9])\s?-?\s?(?:ci|cu) ay/.exec(text);
  if (numbered && !found.some((item) => item.month === Number(numbered[1]))) { found.push({ month: Number(numbered[1]), at: numbered.index }); }
  return found.sort((first, second) => first.at - second.at).map((item) => item.month);
}
function findDate(text) {
  const year = String(result().summary.period_start).slice(0, 4);
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(text);
  if (iso) { return iso[0]; }
  const build = (day, month) => (day >= 1 && day <= 31 && month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null);
  const dotted = /\b(\d{1,2})\.(\d{2})(?:\.\d{4})?\b/.exec(text);
  if (dotted) { return build(Number(dotted[1]), Number(dotted[2])); }
  for (let index = 0; index < 12; index += 1) {
    const before = new RegExp(`\\b(\\d{1,2})(?:\\s?-?\\s?(?:i|u|si|de|da))? ${MONTH_STEMS[index]}`).exec(text);
    const after = new RegExp(`\\b${MONTH_STEMS[index]}${MONTH_SUFFIX} (\\d{1,2})\\b`).exec(text);
    const match = before || after;
    if (match) { return build(Number(match[1]), index + 1); }
  }
  return null;
}
function dateAnswer(date) {
  const daily = result().daily;
  const index = daily && daily.date ? daily.date.findIndex((item) => String(item).slice(0, 10) === date) : -1;
  if (index < 0) { return `${date} datada yoxdur. Data dövrü: ${periodText(result().summary)}.`; }
  const at = (key) => (daily[key] ? daily[key][index] : undefined);
  const summary = result().summary;
  const ids = at('finding_ids') || [];
  const finding = ids.length ? findingById(ids[0]) : null;
  const parts = [`${date}: istehlak ${energyAndMoney(at('actual'), summary)}.`];
  if (at('excess_kwh') > 0) { parts.push(`İsraf payı ${energyAndMoney(at('excess_kwh'), summary)}${ids.length ? ` (${ids.join(', ')})` : ''}.`); }
  else { parts.push(`Normal istehlak ${formatNumber(at('baseline'))} kVt·saat idi, bu gün israf tapıntısına düşmür.`); }
  if (at('avg_temp_c') !== undefined) { parts.push(`Orta temperatur ${formatNumber(at('avg_temp_c'), 1)} °C.`); }
  if (at('event_flag')) { parts.push('Bu gün binada çox adam olub (ehtimal olunan tədbir), qanuni əlavə istehlak ola bilər.'); }
  if (finding) { memory.findingId = finding.identifier; parts.push(causeText(finding)); }
  return parts.join(' ');
}
function codeFinding(text) {
  const match = /\b([tf])-?0*(\d{1,3})\b/.exec(text);
  if (!match) { return null; }
  return ((result() && result().findings) || []).find((finding) => fold(finding.identifier).replace(/^([a-z])-?0*/, '$1') === `${match[1]}${match[2]}`) || null;
}

export function answerOffline(question) {
  const text = fold(question);
  const payload = result();
  const summary = payload && payload.summary;
  const view = context.view;

  if (/^(salam( aleykum)?( necesen)?|hello|hi|(cox )?sag ol(un)?|tesekkur(ler)?( edirem)?)$/.test(text)) {
    return /sag ol|tesekkur/.test(text) ? 'Buyurun! Başqa sualınız olsa, yazın.' : `Salam! ${VIEW_NAMES[view] || ''} bölməsindəsiniz. Aşağıdakı suallardan birini seçin və ya öz sualınızı yazın.`;
  }
  if (/ne ede bilerem|bu bolme(de)? ne|burada ne (ede|etmek|edilir)|nece istifade|bu ekran|bu sehife|ne bacarirsan/.test(text)) {
    return `${VIEW_NAMES[view] || 'Bu bölmə'}: ${VIEW_HELP[view] || VIEW_HELP.overview}`;
  }
  if (/etrafli|haradan bax|harada bax|harada gor|haradan gor|daha cox melumat/.test(text)) {
    const finding = memory.findingId && findingById(memory.findingId);
    const extra = finding ? ` ${finding.identifier} üçün: Tapıntılar bölməsində həmin sətri açın (sübut və yoxlama siyahısı), Təqvimdə ${finding.start_date} tarixinə baxın.` : '';
    return (VIEW_MORE[view] || VIEW_MORE.overview) + extra;
  }
  if (!payload) { return needsData(); }

  const coded = codeFinding(text);
  if (coded) {
    memory.findingId = coded.identifier;
    if (/niye|sebeb|neden|ne ucun/.test(text)) { return causeText(coded); }
    if (/ne etmek|ne edek|tedbir|azalt|qarsisi|hell|duzelt|tovsiye/.test(text)) { return measureText(coded); }
    return `${describeFinding(coded, '')} ${causeText(coded)}`;
  }
  const date = findDate(text);
  if (date) { return dateAnswer(date); }
  const months = findMonths(text);
  if (months.length > 1) { const compared = compareAnswer(months); if (compared) { return compared; } }
  if (months.length) { return periodAnswer(MONTH_NAMES[months[0] - 1], [months[0]], text); }
  if (/hansi ay|aylar uzre|\ben .{0,25}\bay(da|i)?\b|ayliq/.test(text)) { const ranked = rankAnswer(text); if (ranked) { return ranked; } }
  const season = SEASONS.find((item) => item.pattern.test(text));
  if (season && /xerc|istehlak|serf|israf|nece|ne qeder|pul|manat/.test(text)) { return periodAnswer(season.name, season.months, text); }

  if (/en (boyuk|vacib|pis)|en cox israf|esas problem|harada israf/.test(text)) {
    if (/mertebe|otaq/.test(text)) { return floorAnswer(); }
    const top = findingsByExcess()[0];
    return top ? describeFinding(top, 'Ən böyük israf dövrü: ') : 'Bu analizdə israf dövrü tapılmayıb.';
  }
  if (/nece tapinti|nece dovr|nece problem|nece israf|tapinti sayi/.test(text)) {
    const findings = findingsByExcess();
    return `${findings.length} israf dövrü tapılıb${summary.high_confidence_findings !== undefined ? `, ${summary.high_confidence_findings}-i yüksək əminliklə` : ''}. Ən böyüyü: ${findings[0] ? findings[0].identifier + ' · ' + findings[0].category_label : '—'}.`;
  }
  if (/sadala|siyahi|butun tapinti|butun israf|hansi israf|tapintilar(i)? (goster|hansi)/.test(text)) {
    const findings = (payload.findings || []).slice().sort((first, second) => String(first.start_date).localeCompare(String(second.start_date)));
    return `${findings.length} israf dövrü:\n${findings.map((finding) => `${finding.identifier} · ${finding.start_date} – ${finding.end_date} · ${finding.category_label} · ${formatNumber(finding.excess_kwh)} kVt·saat`).join('\n')}`;
  }
  if (/(ikinci|novbeti|diger|sonraki|basqa) (tapinti|dovr|problem)?|bes (ikincisi|o biri|digeri)/.test(text)) {
    const findings = findingsByExcess();
    const index = findings.findIndex((finding) => finding.identifier === memory.findingId);
    const next = findings[index + 1];
    return next ? describeFinding(next, `${ordinal(index + 2)} ən böyük: `) : 'Başqa tapıntı yoxdur — hamısını sadaladım.';
  }
  if (/mertebe|otaq/.test(text)) { return floorAnswer(); }
  if (/(umumi|cemi|butun|illik).*(istehlak|serf|xerc|pul|enerji)|ne qeder (elektrik|enerji|isiq) (serf|istifade|isled)/.test(text) && !/israf|artiq|qenaet|itki/.test(text)) {
    return totalAnswer(summary);
  }
  if (/manat|azn|xerc|pul|qenaet|ne qeder itir|israf ne qeder|artiq (istehlak|enerji)/.test(text)) {
    const days = (Date.parse(summary.period_end) - Date.parse(summary.period_start)) / 86400000 + 1;
    const span = days >= 360 ? '' : ` Diqqət: data cəmi ${Math.round(days)} gündür, ona görə bu rəqəm illik deyil, həmin dövr üçündür.`;
    return `${periodText(summary)} dövründə artıq (israf) istehlak ${formatNumber(summary.total_excess_kwh)} kVt·saat, yəni ${formatNumber(summary.total_excess_azn)} AZN-dir (tarif ${formatNumber(summary.tariff_azn_per_kwh, 3)} AZN/kVt·saat, ümumi istehlakın ${formatNumber(summary.excess_share_of_consumption * 100, 1)}%-i). Baza ssenarisində ${savingWhen()} təxminən ${formatNumber(summary.annual_saving_azn)} AZN qənaət əldə edilə bilər (effektivlik və təkrarlanma fərziyyələri ilə; bu, artıq istehlakın dəyərindən ayrı rəqəmdir); canlı xəbərdarlıq ${formatNumber(summary.alert_preventable_azn)} AZN-in qarşısını alardı.${span}`;
  }
  if (/co2|karbon|emissiya/.test(text)) {
    return `İsrafın CO₂ izi ${formatNumber(summary.total_excess_co2_tonnes, 1)} t-dur (${summary.co2_kg_per_kwh} kq/kVt·saat, mənbə: ${String(summary.co2_source || 'nəticədə göstərilib').split(':')[0]}). Baza ssenarisində ${savingWhen()} ${formatNumber(summary.annual_saving_co2_tonnes, 1)} t CO₂ azala bilər.`;
  }
  if (/bu gun|hemin gun|o gun|secilmis gun|secdiyim gun/.test(text)) { return dayAnswer(); }
  if (/niye|sebeb|neden|ne ucun/.test(text)) {
    const finding = currentFinding();
    if (!finding) { return 'Hansı tapıntını nəzərdə tutursunuz? Əvvəl "Ən böyük israf hansıdır?" soruşun və ya Tapıntılar cədvəlində sətri seçin.'; }
    memory.findingId = finding.identifier;
    return causeText(finding);
  }
  if (/ne etmek|ne edek|tedbir|nece azalt|qarsisi|hell|duzelt|tovsiye|meslehet/.test(text)) {
    const finding = currentFinding() || findingsByExcess()[0];
    if (!finding) { return 'Bu analizdə tədbir tələb edən israf dövrü yoxdur.'; }
    memory.findingId = finding.identifier;
    return measureText(finding);
  }
  if (/\byay|kondisioner|soyutma|isti hava/.test(text)) {
    return 'Yayda kondisionerin işləməsi israf sayılmır: "normal" istehlak eyni temperaturlu adi günlərdən hesablanır və soyutmanı artıq daxil edir. İsraf yalnız ondan ARTIQ olan hissədir.';
  }
  if (/deqiq|etibar|model|\bcv\b|nmbe|sehv/.test(text)) {
    const quality = summary.model_quality;
    if (!quality || !quality.clean_hours) { return 'Model dəqiqliyi bu nəticədə qiymətləndirilməyib.'; }
    return `Normal istehlak modeli təmiz saatlarda CV(RMSE) ${formatNumber(quality.clean_hours.cv_rmse_pct, 1)}%, NMBE ${formatNumber(quality.clean_hours.nmbe_pct, 1)}% xəta verir (ASHRAE Guideline 14 həddi: ≤30% və ±10%) — ${quality.passes ? 'tələbi ödəyir' : 'tələbi ödəmir'}. Yoxlama bütöv həftələrlə kross-validasiya ilə aparılıb; WAPE ${formatNumber(quality.clean_hours.wape_pct, 1)}%. Recall, precision, gecikmə və yalançı xəbərdarlıq "Dəqiqlik" bölməsində ayrıca göstərilir.`;
  }
  if (/istehlak|serfiyyat|serf/.test(text)) { return totalAnswer(summary); }
  return FALLBACK;
}

function floorAnswer() {
  const allocation = result() && result().allocation;
  if (!allocation || !Array.isArray(allocation.floors)) { return 'Mərtəbə payı bu nəticədə yoxdur. Binada bir ümumi sayğac var — mərtəbələr ayrıca ölçülmür.'; }
  const sorted = allocation.floors.slice().sort((first, second) => second.excess_kwh - first.excess_kwh);
  const top = sorted.filter((floor) => floor.rank === sorted[0].rank);
  const names = top.map((floor) => floor.level).join(', ');
  return `Ən çox israf payı ${top.length > 1 ? `${names} mərtəbələrindədir (hər biri` : `${ordinal(top[0].level)} mərtəbədədir (`} ${formatNumber(sorted[0].excess_kwh)} kVt·saat). Diqqət — ${allocation.label || 'simulyasiya'}: ${allocation.note} 3D Modeldə mərtəbəni seçin, paneldə tam siyahı var.`;
}

function dayAnswer() {
  const day = context.day;
  if (!day) { return 'Əvvəl Təqvimdə bir günə klikləyin — sonra həmin gün haqqında soruşun.'; }
  const finding = day.findingIds && findingById(day.findingIds[0]);
  if (finding) { memory.findingId = finding.identifier; }
  const status = day.status === 'excess' ? `israf payı ${formatNumber(day.excess)} kVt·saat (${formatNumber(day.excessAzn)} AZN)` : day.status === 'watch' ? 'normadan bir az yuxarı, amma tapıntı yoxdur' : 'normal gün';
  return `${day.date}: faktiki ${formatNumber(day.actual)}, normal ${formatNumber(day.normal)} kVt·saat — ${status}.${finding ? ` Aid olduğu tapıntı: ${finding.identifier} · ${finding.category_label}. Səbəbini soruşa bilərsiniz.` : ''}${day.event ? ' Bu gün ehtimal olunan tədbir günüdür (insan sayı çox) — qanuni əlavə istehlak ola bilər.' : ''}`;
}

/* ---------- LLM (Groq / Claude, lokal) ---------- */
/* Yığcam kontekst: pulsuz Groq limiti dəqiqədə ~8 000 tokendir. Xam saatlıq data göndərilmir, yalnız yekun rəqəmlər. */
function compactContext(offlineAnswer) {
  const payload = result();
  const summary = payload ? payload.summary : null;
  const findings = (payload && payload.findings) || [];
  const mentioned = String(offlineAnswer || '').match(/\bT\d{2}\b/g) || [];
  const detailIds = [...new Set([memory.findingId, ...mentioned, ...findingsByExcess().slice(0, 3).map((finding) => finding.identifier)].filter(Boolean))].slice(0, 4);
  return {
    bolme: VIEW_NAMES[context.view] || context.view,
    yekun: summary ? {
      dovr: periodText(summary), umumi_istehlak_kwh: Math.round(summary.total_consumption_kwh), umumi_xerc_azn: Math.round(summary.total_cost_azn || summary.total_consumption_kwh * tariffOf(summary)),
      israf_kwh: Math.round(summary.total_excess_kwh), israf_azn: Math.round(summary.total_excess_azn), tarif_azn: summary.tariff_azn_per_kwh,
      illik_qenaet_baza_azn: Math.round(summary.annual_saving_azn), xebardarliq_qarsisini_alardi_azn: Math.round(summary.alert_preventable_azn), israf_co2_ton: summary.total_excess_co2_tonnes,
    } : null,
    aylar_istehlak_israf_kwh: monthsInData().map((month) => { const stats = periodStats([month]); return `${MONTH_NAMES[month - 1]} ${Math.round(stats.actual)}/${Math.round(stats.excess)}`; }),
    tapintilar: findings.map((finding) => `${finding.identifier} | ${finding.category_label} | ${finding.start_date}..${finding.end_date} | ${finding.hours_text || finding.day_part || ''} | ${Math.round(finding.excess_kwh)} kWh`),
    tapinti_detallari: detailIds.map(findingById).filter(Boolean).map((finding) => ({ id: finding.identifier, sebeb_ferziyye: String(finding.cause || '').slice(0, 220), tedbir: String(finding.measure || '').slice(0, 220) })),
    secilmis_gun: context.day ? { tarix: context.day.date, faktiki: context.day.actual, normal: context.day.normal, israf: context.day.excess } : null,
    secilmis_otaq: context.room ? context.room.name : null,
    mertebeler_simulyasiya: payload && payload.allocation && Array.isArray(payload.allocation.floors)
      ? payload.allocation.floors.slice().sort((first, second) => second.excess_kwh - first.excess_kwh).slice(0, 3).map((floor) => `${floor.level}: ${Math.round(floor.excess_kwh)} kWh`) : null,
    tetbiqin_hesabi: offlineAnswer && offlineAnswer !== FALLBACK ? String(offlineAnswer).slice(0, 1500) : null,
  };
}

async function answerWithModel(question, offlineAnswer) {
  const earlier = history.slice(0, -1).slice(-6).map((item) => ({ role: item.role, text: item.text.slice(0, 600) }));
  const response = await fetch('/api/assistant/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, context: compactContext(offlineAnswer), history: earlier }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.answer) { throw new Error(typeof data.detail === 'string' ? data.detail : 'AI cavab vermədi'); }
  return plainText(data.answer);
}
export function plainText(answer) {
  return String(answer).replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,4}\s*/gm, '').replace(/^\s*[-*]\s+/gm, '• ').trim();
}

/* ---------- UI ---------- */
const motionOff = () => document.documentElement.classList.contains('motion-off');
const sourceLabel = (source) => (source === 'offline' ? 'oflayn cavab · analiz nəticəsindən' : PROVIDER_NAMES[source] || 'AI');

function render() {
  const list = document.getElementById('assistant-messages');
  if (!history.length) {
    list.innerHTML = `<li class="el-assistant__msg is-assistant"><p>Salam! Mən elyaro köməkçisiyəm. Hazırda <b>${escapeHtml(VIEW_NAMES[context.view] || '')}</b> bölməsindəsiniz. Sual seçin və ya yazın.</p></li>`;
  } else {
    list.innerHTML = history.map((item) => `<li class="el-assistant__msg is-${item.role}"><p>${escapeHtml(item.text)}</p>${item.role === 'assistant' ? `<small>${sourceLabel(item.source)}${item.note ? ' · ' + escapeHtml(item.note) : ''}</small>` : ''}</li>`).join('');
  }
  if (busy) { list.insertAdjacentHTML('beforeend', '<li class="el-assistant__msg is-assistant is-typing" aria-label="Cavab yazılır"><p><span class="el-assistant__dots" aria-hidden="true"><i></i><i></i><i></i></span></p></li>'); }
  list.scrollTop = list.scrollHeight;
  document.getElementById('assistant-context').textContent = `Kontekst: ${VIEW_NAMES[context.view] || context.view}${context.day ? ' · ' + context.day.date : ''}${memory.findingId ? ' · ' + memory.findingId : ''}`;
  const toggle = document.getElementById('assistant-llm');
  toggle.hidden = !llm.available;
  toggle.setAttribute('aria-pressed', String(llm.enabled));
  toggle.title = 'Açıq olanda sual və analizin yekun rəqəmləri xarici AI serverinə göndərilir; xam saatlıq data göndərilmir';
  toggle.textContent = `${PROVIDER_NAMES[llm.provider] || 'AI'}: ${llm.enabled ? 'açıq' : 'bağlı'}`;
}

/* Yazı animasiyası: son cavab hərf-hərf açılır (Parametrlərdə animasiya bağlıdırsa dərhal görünür) */
function typeOutLast() {
  const list = document.getElementById('assistant-messages');
  const message = list.lastElementChild;
  const paragraph = message && message.classList.contains('is-assistant') ? message.querySelector('p') : null;
  if (!paragraph || motionOff()) { return; }
  const text = paragraph.textContent;
  const duration = Math.min(2400, Math.max(400, text.length * 11));
  const start = Date.now();
  message.classList.add('is-writing');
  list.setAttribute('aria-busy', 'true');
  const step = () => {
    const shown = Math.ceil(text.length * Math.min(1, (Date.now() - start) / duration));
    paragraph.textContent = text.slice(0, shown);
    list.scrollTop = list.scrollHeight;
    if (shown < text.length && paragraph.isConnected) { setTimeout(step, 24); return; }
    message.classList.remove('is-writing');
    list.setAttribute('aria-busy', 'false');
  };
  step();
}

async function ask(question) {
  const trimmed = question.trim();
  if (!trimmed || busy) { return; }
  busy = true;
  history.push({ role: 'user', text: trimmed });
  render();
  const offline = answerOffline(trimmed);
  let entry = { role: 'assistant', text: offline, source: 'offline' };
  if (llm.available && llm.enabled) {
    try { entry = { role: 'assistant', text: await answerWithModel(trimmed, offline), source: llm.provider }; } catch (error) { entry.note = error.message.slice(0, 120); }
  } else if (!motionOff()) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  history.push(entry);
  saveHistory();
  busy = false;
  render();
  typeOutLast();
}

function setOpen(open) {
  const panel = document.getElementById('assistant-panel');
  const button = document.getElementById('assistant-fab');
  button.setAttribute('aria-expanded', String(open));
  if (open) {
    panel.hidden = false;
    requestAnimationFrame(() => panel.classList.add('is-open'));
    render();
    setTimeout(() => document.getElementById('assistant-input').focus(), 50);
  } else {
    panel.classList.remove('is-open');
    const reduced = document.documentElement.classList.contains('motion-off');
    setTimeout(() => { if (!panel.classList.contains('is-open')) { panel.hidden = true; } }, reduced ? 0 : 460);
    button.focus();
  }
}

export function initAssistant(options = {}) {
  getAppState = options.getState || getAppState;
  loadHistory();
  const panel = document.getElementById('assistant-panel');
  document.getElementById('assistant-fab').addEventListener('click', () => setOpen(panel.hidden));
  document.getElementById('assistant-close').addEventListener('click', () => setOpen(false));
  document.getElementById('assistant-clear').addEventListener('click', () => { history = []; memory = { findingId: null }; saveHistory(); render(); });
  document.getElementById('assistant-starters').innerHTML = STARTERS.map((text) => `<button type="button" class="el-assistant__starter">${escapeHtml(text)}</button>`).join('');
  document.getElementById('assistant-starters').addEventListener('click', (event) => { const button = event.target.closest('button'); if (button) { ask(button.textContent); } });
  document.getElementById('assistant-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.getElementById('assistant-input');
    if (busy) { return; }
    const value = input.value; input.value = '';
    ask(value);
  });
  document.getElementById('assistant-llm').addEventListener('click', () => {
    llm.enabled = !llm.enabled;
    try { localStorage.setItem(LLM_PREFERENCE_KEY, llm.enabled ? 'on' : 'off'); } catch (error) { /* keç */ }
    render();
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !panel.hidden && !document.querySelector('.day-modal:not([hidden])')) { setOpen(false); } });
  document.addEventListener('elyaro:view', (event) => { context.view = event.detail.view; if (!panel.hidden) { render(); } });
  document.addEventListener('elyaro:day', (event) => { context.day = event.detail; });
  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'theta-room-selected') { context.room = { name: event.data.roomName, findingIds: event.data.findingIds || [] }; if (event.data.findingIds && event.data.findingIds[0]) { memory.findingId = event.data.findingIds[0]; } }
  });
  fetch('/api/assistant/status').then((response) => (response.ok ? response.json() : { llm_available: false })).then((status) => {
    llm.available = Boolean(status.llm_available);
    llm.provider = status.provider || 'groq';
    let preference = null;
    try { preference = localStorage.getItem(LLM_PREFERENCE_KEY); } catch (error) { /* keç */ }
    llm.enabled = llm.available && preference !== 'off';                 /* açar varsa defolt açıqdır */
    if (!panel.hidden) { render(); }
  }).catch(() => { llm.available = false; });
}
