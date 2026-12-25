/* Səsli izah üçün mətn (saf funksiyalar, testlənir): rəqəmlər sözlə, tarixlər düzgün şəkilçi ilə, qısaltmalar açılır.
   Ekrandakı rəqəmlər dəqiqdir; səsdə böyük rəqəmlər "təxminən" ilə yuvarlaqlaşdırılır (dinləyici üçün). */

const ONES = ['', 'bir', 'iki', 'üç', 'dörd', 'beş', 'altı', 'yeddi', 'səkkiz', 'doqquz'];
const TENS = ['', 'on', 'iyirmi', 'otuz', 'qırx', 'əlli', 'altmış', 'yetmiş', 'səksən', 'doxsan'];
const MONTHS_AT = ['yanvarda', 'fevralda', 'martda', 'apreldə', 'mayda', 'iyunda', 'iyulda', 'avqustda', 'sentyabrda', 'oktyabrda', 'noyabrda', 'dekabrda'];
const MONTHS_FROM = ['yanvardan', 'fevraldan', 'martdan', 'apreldən', 'maydan', 'iyundan', 'iyuldan', 'avqustdan', 'sentyabrdan', 'oktyabrdan', 'noyabrdan', 'dekabrdan'];
const MONTHS_TO = ['yanvara', 'fevrala', 'marta', 'aprelə', 'maya', 'iyuna', 'iyula', 'avqusta', 'sentyabra', 'oktyabra', 'noyabra', 'dekabra'];
/* Edge-in Azərbaycan səsi saniyədə ~14 simvol oxuyur (addım müddətinin təxmini) */
export function estimateSpeechMs(text) { return Math.max(1500, (String(text || '').length / 14) * 1000); }

export const ORDINALS = ['Birinci', 'İkinci', 'Üçüncü', 'Dördüncü', 'Beşinci', 'Altıncı', 'Yeddinci', 'Səkkizinci', 'Doqquzuncu', 'Onuncu'];

function underThousand(number) {
  const hundreds = Math.floor(number / 100);
  const rest = number % 100;
  const parts = [];
  if (hundreds) { parts.push(hundreds > 1 ? `${ONES[hundreds]} yüz` : 'yüz'); }
  if (Math.floor(rest / 10)) { parts.push(TENS[Math.floor(rest / 10)]); }
  if (rest % 10) { parts.push(ONES[rest % 10]); }
  return parts.join(' ');
}

/* 23971 → "iyirmi üç min doqquz yüz yetmiş bir"; 1000 → "min"; 100 → "yüz" */
export function numberWords(value) {
  let number = Math.round(Math.abs(Number(value) || 0));
  if (number === 0) { return 'sıfır'; }
  const parts = [];
  const billions = Math.floor(number / 1e9); number %= 1e9;
  const millions = Math.floor(number / 1e6); number %= 1e6;
  const thousands = Math.floor(number / 1e3); number %= 1e3;
  if (billions) { parts.push(`${underThousand(billions)} milyard`); }
  if (millions) { parts.push(`${underThousand(millions)} milyon`); }
  if (thousands) { parts.push(thousands === 1 ? 'min' : `${underThousand(thousands)} min`); }
  if (number) { parts.push(underThousand(number)); }
  return (Number(value) < 0 ? 'mənfi ' : '') + parts.join(' ');
}

/* Dinləyici üçün yuvarlaqlaşdırma: ≥10 000 → minliyə, ≥1 000 → yüzlüyə, ≥100 → onluğa */
export function roundForSpeech(value) {
  const number = Math.abs(Number(value) || 0);
  const step = number >= 10000 ? 1000 : number >= 1000 ? 100 : number >= 100 ? 10 : 1;
  return Math.round(number / step) * step;
}

/* "təxminən iyirmi dörd min" (yuvarlaqlaşdırma dəyəri dəyişibsə "təxminən" əlavə olunur) */
export function spokenAmount(value) {
  const rounded = roundForSpeech(value);
  return (Math.abs(rounded - Math.abs(Number(value) || 0)) >= 0.5 ? 'təxminən ' : '') + numberWords(rounded);
}

function parts(isoDate) {
  const [year, month, day] = String(isoDate).slice(0, 10).split('-').map(Number);
  return { year, month: month - 1, day };
}

/* "on dörd fevraldan on dörd marta qədər"; eyni gün: "on dörd fevralda" */
export function spokenRange(startDate, endDate) {
  const start = parts(startDate);
  const end = parts(endDate || startDate);
  if (String(startDate).slice(0, 10) === String(endDate || startDate).slice(0, 10)) {
    return `${numberWords(start.day)} ${MONTHS_AT[start.month]}`;
  }
  return `${numberWords(start.day)} ${MONTHS_FROM[start.month]} ${numberWords(end.day)} ${MONTHS_TO[end.month]} qədər`;
}

const DAY_PARTS = {
  'iş saatları': 'iş saatlarında', 'gecə': 'gecələr', 'axşam': 'axşamlar', 'səhər tezdən': 'səhər tezdən',
  'qeyri-iş günü': 'qeyri-iş günlərində', 'bütün gün': 'bütün gün boyu'
};
export function spokenDayPart(dayPart) { return DAY_PARTS[String(dayPart || '').trim()] || ''; }

/* Qısaltmalar və mötərizələr: dinləyici üçün sadə söz. \b yalnız ASCII-dir ("İ" hərfində işləmir): sərhəd Unicode ilə */
function word(abbreviation) { return new RegExp(`(?<!\\p{L})${abbreviation}(?!\\p{L})`, 'gu'); }
const REPLACEMENTS = [
  [/\s*\([^)]*\)/g, ''], [word('İT'), 'kompüter'], [word('AHU'), 'hava hazırlama qurğusu'], [word('VAV'), ''], [word('VRF'), 'kondisioner'],
  [word('HVAC'), 'iqlim sistemi'], [/kVt·saat/g, 'kilovat-saat'], [word('AZN'), 'manat'], [word('ML'), 'maşın öyrənməsi'],
  [/°C/g, ' dərəcə'], [/\s*\/\s*/g, ' və '], [/\s{2,}/g, ' ']
];
export function plainForSpeech(text) {
  let result = String(text || '');
  for (const [pattern, replacement] of REPLACEMENTS) { result = result.replace(pattern, replacement); }
  return result.replace(/\s+([,.])/g, '$1').trim();
}

/* Səbəbin ilk cümləsi (mötərizəsiz). Uzundursa kateqoriyanın qısa şərhi (eyni fərziyyə, dinləyici üçün qısa) */
const SPOKEN_CAUSES = {
  cooling: 'isti havada soyutma lazım olandan çox işləyib',
  ventilation: 'mülayim havada ventilyasiya lazım olandan çox işləyib',
  heating_central: 'mərkəzi isitmə lazım olandan çox işləyib',
  heating_individual: 'fərdi elektrik qızdırıcıları əlavə işləyib',
  after_hours: 'bina boş olanda işıq və cihazlar sönməyib',
  constant_load: 'daim işləyən avadanlığın yükü artıb',
  idle_equipment: 'avadanlıq boş işləyib'
};
const MAXIMUM_CAUSE_LENGTH = 75;
export function shortCause(cause, category) {
  const first = plainForSpeech(String(cause || '').replace(/\s*\([^)]*\)/g, '').split(/\s[—–]\s|[;.]/)[0].trim());
  return first.length > MAXIMUM_CAUSE_LENGTH && SPOKEN_CAUSES[category] ? SPOKEN_CAUSES[category] : first;
}

function sentence(text) { const clean = text.trim(); return clean ? clean.charAt(0).toLocaleUpperCase('az') + clean.slice(1) + (/[.!?]$/.test(clean) ? '' : '.') : ''; }
function lowerFirst(text) { return text ? text.charAt(0).toLocaleLowerCase('az') + text.slice(1) : ''; }

/* Bir tapıntı üçün 3 qısa cümlə (~12 s): nə, hansı gündən hansı günə, neçə manat, niyə. kVt·saat və qənaət ekrandadır. */
export function findingSpeech(finding, tariff, index = 0) {
  const ordinal = ORDINALS[index] || `${numberWords(index + 1)}-ci`;
  const label = lowerFirst(plainForSpeech(finding.categoryLabel || ''));
  const when = finding.kind === 'recurring'
    ? 'il boyu, hər qeyri-iş günü'
    : [spokenRange(finding.startDate, finding.endDate), spokenDayPart(finding.dayPart)].filter(Boolean).join(', ');
  const azn = (Number(finding.excessKwh) || 0) * (Number(tariff) || 0);
  return [
    `${ordinal}: ${label}`,
    `${when}: ${spokenAmount(azn)} manat itki`,
    `Ehtimal olunan səbəb: ${lowerFirst(shortCause(finding.cause, finding.category))}`
  ].map(sentence).join(' ');
}

/* Canlı xəbərdarlıq: "Diqqət! İstehlak normadan altmış faiz yüksəkdir. Ehtimal olunan səbəb: soyutma. ..." */
export function alertSpeech({ percent, categoryLabel, dailyLossAzn }) {
  const lines = [`Diqqət! İstehlak normadan ${numberWords(Math.round(Math.max(0, Number(percent) || 0)))} faiz yüksəkdir`];
  const label = lowerFirst(plainForSpeech(categoryLabel || ''));
  if (label) { lines.push(`Ehtimal olunan səbəb: ${label}`); }
  if (Number(dailyLossAzn) >= 1) { lines.push(`Reaksiya olmasa, gündə ${spokenAmount(dailyLossAzn)} manat itki`); }
  return lines.map(sentence).join(' ');
}

export function openingSpeech({ buildingName, findingCount, totalAzn, shownCount }) {
  return [
    `${buildingName || 'Bina'}: süni intellekt modeli normal istehlakı öyrəndi və ${numberWords(findingCount)} israf dövrü tapdı, cəmi ${spokenAmount(totalAzn)} manat itki`,
    shownCount ? `Ən böyük ${numberWords(shownCount)} dövrə tarix sırası ilə baxaq` : ''
  ].filter(Boolean).map(sentence).join(' ');
}
