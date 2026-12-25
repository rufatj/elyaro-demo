/* Günəşin mövqeyi (kitabxanasız): NOAA sadələşdirilmiş alqoritmi — deklinasiya, vaxt tənliyi, saat bucağı. Dəqiqlik ~0,5°.
   Saf modul (three.js-siz) — node testləri. Yerli vaxt + UTC fərqi (Bakı: +4, yay vaxtı yoxdur). */

const RAD = Math.PI / 180;

function dayOfYear(year, month, day) {
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
}

/* date: 'YYYY-MM-DD', hours: yerli saat (onluq, məs. 14.5), location: { latitude, longitude, utcOffsetHours }
   Qaytarır: { altitude, azimuth } dərəcə ilə; azimut şimaldan saat əqrəbi istiqamətində (90 = şərq, 180 = cənub) */
export function solarPosition(date, hours, location) {
  const [year, month, day] = date.split('-').map(Number);
  const latitude = location.latitude * RAD;
  const daysInYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  const gamma = (2 * Math.PI / daysInYear) * (dayOfYear(year, month, day) - 1 + (hours - 12) / 24);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const timeOffset = equationOfTime + 4 * location.longitude - 60 * location.utcOffsetHours;
  const trueSolarMinutes = hours * 60 + timeOffset;
  const hourAngle = (trueSolarMinutes / 4 - 180) * RAD;
  const cosZenith = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle);
  const zenith = Math.acos(Math.max(-1, Math.min(1, cosZenith)));
  const azimuth = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude)) / RAD + 180 + 360) % 360;
  return { altitude: 90 - zenith / RAD, azimuth, declination: declination / RAD };
}

/* Gün işığı səviyyəsi 0…1: −6° (vətəndaş alaqaranlığı) altında gecə, +6° üstündə tam gündüz, arada hamar keçid */
export function daylightFactor(altitude) {
  const t = Math.max(0, Math.min(1, (altitude + 6) / 12));
  return t * t * (3 - 2 * t);
}

/* Gün doğuşu və batışı (yerli saat, onluq) — 1 dəqiqəlik addımla axtarış (sadə və etibarlı) */
export function sunTimes(date, location) {
  let sunrise = null; let sunset = null;
  let previous = solarPosition(date, 0, location).altitude;
  for (let minute = 1; minute <= 1440; minute += 1) {
    const current = solarPosition(date, minute / 60, location).altitude;
    if (previous < -0.833 && current >= -0.833 && sunrise === null) { sunrise = minute / 60; }
    if (previous >= -0.833 && current < -0.833) { sunset = minute / 60; }
    previous = current;
  }
  return { sunrise, sunset };
}

export function formatClock(hours) {
  if (hours === null || hours === undefined) { return '—'; }
  const total = Math.round(hours * 60);
  return String(Math.floor(total / 60) % 24).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}
