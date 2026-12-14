import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Bike,
  Sun,
  CloudSun,
  Cloud,
  CloudFog,
  CloudRain,
  CloudLightning,
  Snowflake,
  Wind,
  Droplets,
  Thermometer,
  Calendar,
  Settings,
  RefreshCw,
  RotateCcw,
  X,
  AlertCircle,
  AlertTriangle,
  Navigation,
} from 'lucide-react';

const STORAGE_KEY = 'pendelwetter_config_v2';

const DEFAULT_CONFIG = {
  startLocation: {
    name: '71679 Asperg',
    query: '71679',
    latitude: 48.9056,
    longitude: 9.1408,
  },
  destLocation: {
    name: '71287 Weissach',
    query: '71287',
    latitude: 48.8369,
    longitude: 8.9114,
  },
  outboundStart: '06:30',
  outboundEnd: '08:30',
  returnStart: '16:30',
  returnEnd: '19:30',
  coldThreshold: 3,
  windThreshold: 25,
  rainThreshold: 0.2,
  groundFrostEnabled: true,
};

function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function formatMinutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getRelativeDayKey(dayOffset = 0, now = new Date()) {
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
  return formatDateKey(target);
}

function getDefaultDayOffset(now = new Date()) {
  return now.getHours() >= 18 ? 1 : 0;
}

function formatShortGermanDate(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  });
}

function getWindDirectionLabel(deg) {
  if (typeof deg !== 'number' || Number.isNaN(deg)) return '—';
  const dirs = [
    'N', 'NNO', 'NO', 'ONO',
    'O', 'OSO', 'SO', 'SSO',
    'S', 'SSW', 'SW', 'WSW',
    'W', 'WNW', 'NW', 'NNW',
  ];
  const idx = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return dirs[idx];
}

function computeBearing(lat1, lon1, lat2, lon2) {
  if (
    typeof lat1 !== 'number' ||
    typeof lon1 !== 'number' ||
    typeof lat2 !== 'number' ||
    typeof lon2 !== 'number'
  ) {
    return 0;
  }
  const toRad = (v) => (v * Math.PI) / 180;
  const toDeg = (v) => (v * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function getRelativeWindLabel(windFromDeg, travelBearingDeg) {
  if (typeof windFromDeg !== 'number' || Number.isNaN(windFromDeg)) {
    return 'Richtung offen';
  }
  const windFrom = ((windFromDeg % 360) + 360) % 360;
  const travelDir = ((travelBearingDeg % 360) + 360) % 360;
  const tailwindFrom = (travelDir + 180) % 360;

  const angleDiff = (a, b) => {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
  };

  if (angleDiff(windFrom, travelDir) <= 45) return 'Gegenwind';
  if (angleDiff(windFrom, tailwindFrom) <= 45) return 'Rückenwind';
  return 'Seitenwind';
}

function getWeatherIcon(code, isDay = 1) {
  if (code === 0) {
    return <Sun className="w-3.5 h-3.5 text-amber-500" />;
  }
  if (code === 1 || code === 2) {
    return <CloudSun className="w-3.5 h-3.5 text-amber-500" />;
  }
  if (code === 3) {
    return <Cloud className="w-3.5 h-3.5 text-slate-500" />;
  }
  if (code === 45 || code === 48) {
    return <CloudFog className="w-3.5 h-3.5 text-slate-500" />;
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain className="w-3.5 h-3.5 text-sky-600" />;
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <Snowflake className="w-3.5 h-3.5 text-cyan-600" />;
  }
  if (code >= 95) {
    return <CloudLightning className="w-3.5 h-3.5 text-violet-600" />;
  }
  return <CloudSun className="w-3.5 h-3.5 text-amber-500" />;
}

function buildFallbackDaySeries(dateKey, seedOffset = 0) {
  const hours = [];
  for (let h = 0; h < 24; h++) {
    const wave = Math.sin(((h - 8) / 24) * Math.PI * 2);
    const temp = Number((4.5 + wave * 4.2 + seedOffset).toFixed(1));
    const windSpeed = Number(
      (12 + Math.cos((h / 24) * Math.PI * 2) * 5 + (seedOffset > 0 ? 3 : 0)).toFixed(1)
    );
    const precip = h >= 7 && h <= 9 ? 1.1 : h >= 17 && h <= 18 ? 0.6 : 0.0;
    const precipProb = precip >= 1 ? 80 : precip > 0 ? 55 : h >= 6 && h <= 19 ? 20 : 10;
    const isDay = h >= 7 && h <= 17 ? 1 : 0;
    const weatherCode = precip >= 1 ? 61 : temp < 2.5 && h < 8 ? 45 : h >= 11 && h <= 15 ? 2 : 3;
    const windDirection = (235 + h * 5 + seedOffset * 12) % 360;
    const cloudCover = precip > 0 ? 85 : h >= 11 && h <= 15 ? 35 : 55;
    const dewPoint = Number((temp - (precip > 0 ? 1.2 : 2.8)).toFixed(1));

    hours.push({
      time: `${dateKey}T${String(h).padStart(2, '0')}:00`,
      hour: h,
      temp,
      windSpeed,
      windDirection,
      precip,
      precipProb,
      weatherCode,
      isDay,
      cloudCover,
      dewPoint,
    });
  }
  return hours;
}

function buildFallbackForecast(config) {
  const now = new Date();
  const days = {};
  for (let offset = -1; offset <= 3; offset++) {
    const key = getRelativeDayKey(offset, now);
    days[key] = {
      start: buildFallbackDaySeries(key, 0),
      dest: buildFallbackDaySeries(key, 0.4),
    };
  }
  return {
    fetchedAt: now.toISOString(),
    source: 'Offline-Fallback',
    startName: config.startLocation.name,
    destName: config.destLocation.name,
    days,
  };
}

async function geocodeLocation(queryStr, fallbackLoc) {
  const cleaned = (queryStr || '').trim();
  if (!cleaned) return fallbackLoc;
  const plzMatch = /^\d{5}$/.exec(cleaned);
  if (!plzMatch) return fallbackLoc;
  const plz = plzMatch[0];

  try {
    const zipRes = await fetch(`https://api.zippopotam.us/de/${encodeURIComponent(plz)}`);
    if (zipRes.ok) {
      const zipData = await zipRes.json();
      if (
        zipData['country abbreviation'] === 'DE' &&
        Array.isArray(zipData.places) &&
        zipData.places.length > 0
      ) {
        const place = zipData.places[0];
        const lat = parseFloat(place.latitude);
        const lon = parseFloat(place.longitude);
        const cityName = (place['place name'] || '').trim();
        if (cityName && Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            name: `${plz} ${cityName}`,
            query: plz,
            latitude: lat,
            longitude: lon,
          };
        }
      }
    }
  } catch {
    // Fallback auf Nominatim Deutschland
  }

  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?postalcode=${encodeURIComponent(
      plz
    )}&countrycodes=de&format=json&addressdetails=1&limit=1`;
    const nomRes = await fetch(nomUrl, {
      headers: { Accept: 'application/json' },
    });
    if (nomRes.ok) {
      const nomData = await nomRes.json();
      if (Array.isArray(nomData) && nomData.length > 0) {
        const item = nomData[0];
        const addr = item.address || {};
        const cityName =
          addr.city ||
          addr.town ||
          addr.village ||
          addr.municipality ||
          (item.display_name || '').split(',')[0].trim();
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        if (cityName && Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            name: `${plz} ${cityName}`,
            query: plz,
            latitude: lat,
            longitude: lon,
          };
        }
      }
    }
  } catch {
    // Keine ausländischen Treffer zulassen
  }

  return fallbackLoc;
}

async function fetchLocationHourly(loc, pastDays = 1, forecastDays = 4) {
  const params = new URLSearchParams({
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    hourly:
      'temperature_2m,precipitation,precipitation_probability,wind_speed_10m,wind_direction_10m,weather_code,is_day,cloud_cover,dew_point_2m',
    past_days: String(pastDays),
    forecast_days: String(forecastDays),
    timezone: 'Europe/Berlin',
  });

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Wetterdaten konnten nicht geladen werden');
  const data = await res.json();
  const h = data.hourly;
  if (!h || !Array.isArray(h.time)) throw new Error('Ungültige Wetterdaten');

  const byDay = {};
  for (let i = 0; i < h.time.length; i++) {
    const ts = h.time[i];
    const [dateKey, hm] = ts.split('T');
    const hour = parseInt(hm.slice(0, 2), 10);
    if (!byDay[dateKey]) byDay[dateKey] = [];
    byDay[dateKey].push({
      time: ts,
      hour,
      temp: h.temperature_2m[i],
      windSpeed: h.wind_speed_10m[i],
      windDirection: h.wind_direction_10m[i],
      precip: h.precipitation[i] ?? 0,
      precipProb:
        Array.isArray(h.precipitation_probability) &&
        typeof h.precipitation_probability[i] === 'number'
          ? h.precipitation_probability[i]
          : 0,
      weatherCode: h.weather_code[i],
      isDay: h.is_day ? h.is_day[i] : hour >= 7 && hour <= 17 ? 1 : 0,
      cloudCover: h.cloud_cover ? h.cloud_cover[i] : 50,
      dewPoint: h.dew_point_2m ? h.dew_point_2m[i] : h.temperature_2m[i] - 2,
    });
  }
  return byDay;
}

function getWindowPoints(daySeriesPrimary, daySeriesSecondary, startMin, endMin, switchMin) {
  if (!Array.isArray(daySeriesPrimary) || daySeriesPrimary.length === 0) return [];
  const points = [];
  for (let m = startMin; m <= endMin; m += 15) {
    const h = Math.min(23, Math.floor(m / 60));
    const useSecondary = m >= switchMin;
    const srcArr =
      useSecondary && Array.isArray(daySeriesSecondary) && daySeriesSecondary.length
        ? daySeriesSecondary
        : daySeriesPrimary;
    const entry = srcArr[h] || daySeriesPrimary[h] || daySeriesPrimary[0];
    points.push({
      minutes: m,
      label: formatMinutesToTime(m),
      useSecondary,
      ...entry,
    });
  }
  return points;
}

function evaluateWindowMetrics(points, travelBearingDeg, thresholds) {
  const coldThreshold =
    typeof thresholds?.coldThreshold === 'number'
      ? thresholds.coldThreshold
      : DEFAULT_CONFIG.coldThreshold;
  const windThreshold =
    typeof thresholds?.windThreshold === 'number'
      ? thresholds.windThreshold
      : DEFAULT_CONFIG.windThreshold;
  const rainThreshold =
    typeof thresholds?.rainThreshold === 'number'
      ? thresholds.rainThreshold
      : DEFAULT_CONFIG.rainThreshold;
  const groundFrostEnabled =
    typeof thresholds?.groundFrostEnabled === 'boolean'
      ? thresholds.groundFrostEnabled
      : DEFAULT_CONFIG.groundFrostEnabled;

  if (!points || points.length === 0) {
    return {
      minTemp: null,
      maxTemp: null,
      maxWind: null,
      avgWindDir: null,
      relWind: '—',
      totalPrecip: 0,
      frostRisk: false,
      coldAlert: false,
      windAlert: false,
      rainAlert: false,
    };
  }

  let minTemp = Infinity;
  let maxTemp = -Infinity;
  let maxWind = -Infinity;
  let totalPrecip = 0;
  let frostRisk = false;
  let sumSin = 0;
  let sumCos = 0;
  let dirCount = 0;

  for (const p of points) {
    if (typeof p.temp === 'number') {
      if (p.temp < minTemp) minTemp = p.temp;
      if (p.temp > maxTemp) maxTemp = p.temp;
    }
    if (typeof p.windSpeed === 'number' && p.windSpeed > maxWind) {
      maxWind = p.windSpeed;
    }
    if (typeof p.precip === 'number') {
      totalPrecip += p.precip * 0.25;
    }
    if (typeof p.windDirection === 'number' && !Number.isNaN(p.windDirection)) {
      const rad = (p.windDirection * Math.PI) / 180;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
      dirCount += 1;
    }

    const dewDiff =
      typeof p.temp === 'number' && typeof p.dewPoint === 'number'
        ? Math.abs(p.temp - p.dewPoint)
        : 2.0;
    const clearSky = typeof p.cloudCover === 'number' ? p.cloudCover <= 55 : true;
    const calmWind = typeof p.windSpeed === 'number' ? p.windSpeed <= 18 : true;
    if (
      groundFrostEnabled &&
      typeof p.temp === 'number' &&
      p.temp <= 4.0 &&
      calmWind &&
      (clearSky || dewDiff <= 1.8 || p.temp <= 1.0)
    ) {
      frostRisk = true;
    }
  }

  const avgWindDir =
    dirCount > 0
      ? ((Math.atan2(sumSin / dirCount, sumCos / dirCount) * 180) / Math.PI + 360) % 360
      : null;
  const relWind = getRelativeWindLabel(avgWindDir, travelBearingDeg);

  return {
    minTemp: Number.isFinite(minTemp) ? minTemp : null,
    maxTemp: Number.isFinite(maxTemp) ? maxTemp : null,
    maxWind: Number.isFinite(maxWind) ? maxWind : null,
    avgWindDir,
    relWind,
    totalPrecip: Number(totalPrecip.toFixed(1)),
    frostRisk,
    coldAlert: Number.isFinite(minTemp) && minTemp < coldThreshold,
    windAlert: Number.isFinite(maxWind) && maxWind >= windThreshold,
    rainAlert: totalPrecip >= rainThreshold,
  };
}

function hasAnyDayAlert(dayData, config, bearingOutbound, bearingReturn) {
  if (!dayData?.start?.length) return false;
  const outStart = parseTimeToMinutes(config.outboundStart) ?? 420;
  const outEnd = parseTimeToMinutes(config.outboundEnd) ?? 495;
  const outSwitch = Math.round((outStart + outEnd) / 2);

  const retStart = parseTimeToMinutes(config.returnStart) ?? 1020;
  const retEnd = parseTimeToMinutes(config.returnEnd) ?? 1110;
  const retSwitch = Math.round((retStart + retEnd) / 2);

  const outPts = getWindowPoints(
    dayData.start,
    dayData.dest,
    outStart,
    outEnd,
    outSwitch
  );
  const retPts = getWindowPoints(
    dayData.dest || dayData.start,
    dayData.start,
    retStart,
    retEnd,
    retSwitch
  );

  const outM = evaluateWindowMetrics(outPts, bearingOutbound, config);
  const retM = evaluateWindowMetrics(retPts, bearingReturn, config);

  return (
    outM.coldAlert ||
    outM.windAlert ||
    outM.rainAlert ||
    outM.frostRisk ||
    retM.coldAlert ||
    retM.windAlert ||
    retM.rainAlert ||
    retM.frostRisk
  );
}

export default function App() {
  const [config, setConfig] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_CONFIG,
          ...parsed,
          startLocation: {
            ...DEFAULT_CONFIG.startLocation,
            ...(parsed.startLocation || {}),
          },
          destLocation: {
            ...DEFAULT_CONFIG.destLocation,
            ...(parsed.destLocation || {}),
          },
          coldThreshold:
            typeof parsed.coldThreshold === 'number' && Number.isFinite(parsed.coldThreshold)
              ? parsed.coldThreshold
              : DEFAULT_CONFIG.coldThreshold,
          windThreshold:
            typeof parsed.windThreshold === 'number' && Number.isFinite(parsed.windThreshold)
              ? parsed.windThreshold
              : DEFAULT_CONFIG.windThreshold,
          rainThreshold:
            typeof parsed.rainThreshold === 'number' && Number.isFinite(parsed.rainThreshold)
              ? parsed.rainThreshold
              : DEFAULT_CONFIG.rainThreshold,
          groundFrostEnabled:
            typeof parsed.groundFrostEnabled === 'boolean'
              ? parsed.groundFrostEnabled
              : true,
        };
      }
    } catch {
      // Fallback auf Standardkonfiguration
    }
    return DEFAULT_CONFIG;
  });

  const [dayOffset, setDayOffset] = useState(() => getDefaultDayOffset(new Date()));
  const [forecast, setForecast] = useState(() => buildFallbackForecast(DEFAULT_CONFIG));
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState(config);
  const [formError, setFormError] = useState('');
  const [hoveredHour, setHoveredHour] = useState(null);

  const lastRefreshRef = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Speicherfehler ignorieren
    }
  }, [config]);

  const loadWeather = useCallback(
    async (targetConfig = config, force = false) => {
      const nowMs = Date.now();
      if (!force && nowMs - lastRefreshRef.current < 60 * 1000) {
        return;
      }
      lastRefreshRef.current = nowMs;
      setLoading(true);
      setErrorMsg('');

      try {
        const [startGeo, destGeo] = await Promise.all([
          geocodeLocation(targetConfig.startLocation.query, targetConfig.startLocation),
          geocodeLocation(targetConfig.destLocation.query, targetConfig.destLocation),
        ]);

        const [startByDay, destByDay] = await Promise.all([
          fetchLocationHourly(startGeo, 1, 4),
          fetchLocationHourly(destGeo, 1, 4),
        ]);

        const allKeys = new Set([
          ...Object.keys(startByDay),
          ...Object.keys(destByDay),
        ]);
        const daysMap = {};
        for (const key of allKeys) {
          daysMap[key] = {
            start: startByDay[key] || buildFallbackDaySeries(key, 0),
            dest: destByDay[key] || buildFallbackDaySeries(key, 0.4),
          };
        }

        setForecast({
          fetchedAt: new Date().toISOString(),
          source: 'Open-Meteo',
          startName: startGeo.name,
          destName: destGeo.name,
          days: daysMap,
        });

        setConfig((prev) => ({
          ...prev,
          startLocation: startGeo,
          destLocation: destGeo,
        }));
      } catch {
        setErrorMsg('Live-Daten aktuell nicht erreichbar – Offline-Werte aktiv.');
        setForecast((prev) => {
          const base =
            prev?.days && Object.keys(prev.days).length > 0
              ? prev
              : buildFallbackForecast(targetConfig);
          return {
            ...base,
            startName: targetConfig.startLocation.name,
            destName: targetConfig.destLocation.name,
          };
        });
      } finally {
        setLoading(false);
      }
    },
    [config]
  );

  useEffect(() => {
    loadWeather(config, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const syncDayAndRefresh = () => {
      const now = new Date();
      if (now.getHours() >= 18) {
        setDayOffset((prev) => (prev === 0 ? 1 : prev));
      }
      loadWeather(config, false);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncDayAndRefresh();
      }
    };

    const onFocus = () => {
      syncDayAndRefresh();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
    };
  }, [config, loadWeather]);

  const activeDayKey = getRelativeDayKey(dayOffset, new Date());
  const activeDayData =
    forecast.days?.[activeDayKey] || {
      start: buildFallbackDaySeries(activeDayKey, 0),
      dest: buildFallbackDaySeries(activeDayKey, 0.4),
    };

  const bearingOutbound = useMemo(
    () =>
      computeBearing(
        config.startLocation.latitude,
        config.startLocation.longitude,
        config.destLocation.latitude,
        config.destLocation.longitude
      ),
    [
      config.startLocation.latitude,
      config.startLocation.longitude,
      config.destLocation.latitude,
      config.destLocation.longitude,
    ]
  );

  const bearingReturn = (bearingOutbound + 180) % 360;

  const outStartMin = parseTimeToMinutes(config.outboundStart) ?? 420;
  const outEndMin = parseTimeToMinutes(config.outboundEnd) ?? 495;
  const outSwitchMin = Math.round((outStartMin + outEndMin) / 2);

  const retStartMin = parseTimeToMinutes(config.returnStart) ?? 1020;
  const retEndMin = parseTimeToMinutes(config.returnEnd) ?? 1110;
  const retSwitchMin = Math.round((retStartMin + retEndMin) / 2);

  const outboundPoints = useMemo(
    () =>
      getWindowPoints(
        activeDayData.start,
        activeDayData.dest,
        outStartMin,
        outEndMin,
        outSwitchMin
      ),
    [activeDayData.start, activeDayData.dest, outStartMin, outEndMin, outSwitchMin]
  );

  const returnPoints = useMemo(
    () =>
      getWindowPoints(
        activeDayData.dest,
        activeDayData.start,
        retStartMin,
        retEndMin,
        retSwitchMin
      ),
    [activeDayData.dest, activeDayData.start, retStartMin, retEndMin, retSwitchMin]
  );

  const outboundMetrics = useMemo(
    () =>
      evaluateWindowMetrics(
        outboundPoints,
        bearingOutbound,
        config
      ),
    [outboundPoints, bearingOutbound, config]
  );

  const returnMetrics = useMemo(
    () =>
      evaluateWindowMetrics(
        returnPoints,
        bearingReturn,
        config
      ),
    [returnPoints, bearingReturn, config]
  );

  const chartSeries = useMemo(() => {
    const startArr = activeDayData.start || [];
    const destArr = activeDayData.dest || startArr;
    return Array.from({ length: 24 }, (_, h) => {
      const m = h * 60;
      const inOut = m >= outStartMin && m <= outEndMin;
      const inRet = m >= retStartMin && m <= retEndMin;
      const activeLoc = m >= outSwitchMin && m < retSwitchMin ? 'dest' : 'start';

      const base =
        activeLoc === 'dest' ? destArr[h] || startArr[h] : startArr[h] || destArr[h];

      let commuteLeg = null;
      if (inOut) commuteLeg = 'outbound';
      else if (inRet) commuteLeg = 'return';

      const windDirection =
        typeof base?.windDirection === 'number' ? base.windDirection : 0;

      const relWind =
        commuteLeg === 'outbound'
          ? getRelativeWindLabel(windDirection, bearingOutbound)
          : commuteLeg === 'return'
          ? getRelativeWindLabel(windDirection, bearingReturn)
          : null;

      return {
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        temp: typeof base?.temp === 'number' ? base.temp : 0,
        windSpeed: typeof base?.windSpeed === 'number' ? base.windSpeed : 0,
        windDirection,
        precip: typeof base?.precip === 'number' ? base.precip : 0,
        precipProb:
          typeof base?.precipProb === 'number'
            ? Math.min(100, Math.max(0, base.precipProb))
            : 0,
        weatherCode: base?.weatherCode ?? 2,
        isDay: base?.isDay ?? (h >= 7 && h <= 17 ? 1 : 0),
        commuteLeg,
        relWind,
        activeLoc,
      };
    });
  }, [
    activeDayData.start,
    activeDayData.dest,
    outStartMin,
    outEndMin,
    outSwitchMin,
    retStartMin,
    retEndMin,
    retSwitchMin,
    bearingOutbound,
    bearingReturn,
  ]);

  const tempBounds = useMemo(() => {
    const temps = chartSeries.map((d) => d.temp);
    const rawMin = Math.min(...temps);
    const rawMax = Math.max(...temps);
    const minT = Math.floor(Math.min(rawMin, 0) / 2) * 2;
    const maxT = Math.ceil(Math.max(rawMax, 10) / 2) * 2;
    return {
      minT,
      maxT,
      span: Math.max(4, maxT - minT),
    };
  }, [chartSeries]);

  const tempPolylinePoints = useMemo(() => {
    return chartSeries
      .map((pt, idx) => {
        const x = ((idx + 0.5) / 24) * 240;
        const norm = (pt.temp - tempBounds.minT) / tempBounds.span;
        const y = 100 - Math.max(0, Math.min(1, norm)) * 84 - 8;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [chartSeries, tempBounds]);

  const precipProbPolylinePoints = useMemo(() => {
    return chartSeries
      .map((pt, idx) => {
        const x = ((idx + 0.5) / 24) * 240;
        const norm = Math.max(0, Math.min(100, pt.precipProb)) / 100;
        const y = 100 - norm * 84 - 8;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [chartSeries]);

  const dayButtons = useMemo(() => {
    const now = new Date();
    return [
      { offset: 0, title: 'Heute', key: getRelativeDayKey(0, now) },
      { offset: 1, title: 'Morgen', key: getRelativeDayKey(1, now) },
      { offset: 2, title: 'Übermorgen', key: getRelativeDayKey(2, now) },
    ].map((btn) => {
      const dData = forecast.days?.[btn.key];
      const alert = hasAnyDayAlert(dData, config, bearingOutbound, bearingReturn);
      return {
        ...btn,
        dateLabel: formatShortGermanDate(btn.key),
        hasAlert: alert,
      };
    });
  }, [forecast.days, config, bearingOutbound, bearingReturn]);

  const openSettings = () => {
    setDraft(config);
    setFormError('');
    setSettingsOpen(true);
  };

  const resetDraftToDefault = () => {
    setDraft(DEFAULT_CONFIG);
    setFormError('');
  };

  const handleSaveSettings = (e) => {
    e.preventDefault();
    const oStart = parseTimeToMinutes(draft.outboundStart);
    const oEnd = parseTimeToMinutes(draft.outboundEnd);
    const rStart = parseTimeToMinutes(draft.returnStart);
    const rEnd = parseTimeToMinutes(draft.returnEnd);

    if (
      oStart === null ||
      oEnd === null ||
      rStart === null ||
      rEnd === null
    ) {
      setFormError('Bitte alle Uhrzeiten im Format HH:MM (00:00–23:59) gültig eintragen.');
      return;
    }

    if (oEnd <= oStart) {
      setFormError('Bei der Hinfahrt muss die Ankunftszeit nach der Abfahrtszeit liegen.');
      return;
    }

    if (rEnd <= rStart) {
      setFormError('Bei der Rückfahrt muss die Ankunftszeit nach der Abfahrtszeit liegen.');
      return;
    }

    const startPlz = /^\d{5}$/.exec(draft.startLocation.query.trim())?.[0];
    const destPlz = /^\d{5}$/.exec(draft.destLocation.query.trim())?.[0];

    if (!startPlz || !destPlz) {
      setFormError('Bitte für Start und Ziel jeweils eine gültige deutsche 5-stellige Postleitzahl eingeben.');
      return;
    }

    const parsedCold = Number(String(draft.coldThreshold).replace(',', '.'));
    const parsedWind = Number(String(draft.windThreshold).replace(',', '.'));
    const parsedRain = Number(String(draft.rainThreshold).replace(',', '.'));

    if (
      !Number.isFinite(parsedCold) ||
      !Number.isFinite(parsedWind) ||
      parsedWind < 0 ||
      !Number.isFinite(parsedRain) ||
      parsedRain < 0
    ) {
      setFormError('Bitte gültige Zahlenwerte für die Warnschwellen (Kälte, Wind, Regen) eingeben.');
      return;
    }

    const isSameStart = startPlz === config.startLocation.query;
    const isSameDest = destPlz === config.destLocation.query;
    const nextStartName = isSameStart ? draft.startLocation.name : startPlz;
    const nextDestName = isSameDest ? draft.destLocation.name : destPlz;

    const updated = {
      ...draft,
      startLocation: {
        ...draft.startLocation,
        query: startPlz,
        name: nextStartName,
      },
      destLocation: {
        ...draft.destLocation,
        query: destPlz,
        name: nextDestName,
      },
      outboundStart: formatMinutesToTime(oStart),
      outboundEnd: formatMinutesToTime(oEnd),
      returnStart: formatMinutesToTime(rStart),
      returnEnd: formatMinutesToTime(rEnd),
      coldThreshold: parsedCold,
      windThreshold: parsedWind,
      rainThreshold: parsedRain,
      groundFrostEnabled: Boolean(draft.groundFrostEnabled),
    };

    setConfig(updated);
    setForecast((prev) => ({
      ...prev,
      startName: nextStartName,
      destName: nextDestName,
    }));
    setSettingsOpen(false);
    loadWeather(updated, true);
  };

  const alertCards = [
    {
      id: 'cold',
      title: `Kälte (< ${config.coldThreshold} °C)`,
      active: outboundMetrics.coldAlert || returnMetrics.coldAlert,
      detail:
        outboundMetrics.coldAlert || returnMetrics.coldAlert
          ? `Min. ${Math.min(
              outboundMetrics.minTemp ?? 99,
              returnMetrics.minTemp ?? 99
            ).toFixed(1)} °C im Pendelfenster`
          : 'Im unkritischen Bereich',
      icon: <Thermometer className="w-4 h-4" />,
    },
    {
      id: 'frost',
      title: 'Bodenfrost',
      active: config.groundFrostEnabled && (outboundMetrics.frostRisk || returnMetrics.frostRisk),
      detail: !config.groundFrostEnabled
        ? 'Warnung deaktiviert'
        : outboundMetrics.frostRisk || returnMetrics.frostRisk
        ? 'Erhöhtes Risiko am Boden/Radweg'
        : 'Kein Bodenfrost-Risiko',
      icon: <Snowflake className="w-4 h-4" />,
    },
    {
      id: 'wind',
      title: `Wind (≥ ${config.windThreshold} km/h)`,
      active: outboundMetrics.windAlert || returnMetrics.windAlert,
      detail:
        outboundMetrics.windAlert || returnMetrics.windAlert
          ? `Spitzen bis ${Math.max(
              outboundMetrics.maxWind ?? 0,
              returnMetrics.maxWind ?? 0
            ).toFixed(0)} km/h`
          : `Max. ${Math.max(
              outboundMetrics.maxWind ?? 0,
              returnMetrics.maxWind ?? 0
            ).toFixed(0)} km/h`,
      icon: <Wind className="w-4 h-4" />,
    },
    {
      id: 'rain',
      title: `Regen (≥ ${config.rainThreshold} mm)`,
      active: outboundMetrics.rainAlert || returnMetrics.rainAlert,
      detail:
        outboundMetrics.rainAlert || returnMetrics.rainAlert
          ? `Bis ${(
              outboundMetrics.totalPrecip + returnMetrics.totalPrecip
            ).toFixed(1)} mm im Fenster`
          : 'Kein nennenswerter Regen',
      icon: <Droplets className="w-4 h-4" />,
    },
  ];

  const activeHoverPoint =
    typeof hoveredHour === 'number' ? chartSeries[hoveredHour] : null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-10">
      <div className="max-w-3xl mx-auto px-4 pt-4 space-y-4">
        {/* Kopfzeile */}
        <header className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Bike className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-black" style={{ color: '#000000' }}>
                PendelWetter
              </h1>
              <p className="text-xs text-slate-600 flex items-center gap-1.5">
                <span>{config.startLocation.name || forecast.startName}</span>
                <Navigation className="w-3 h-3 text-slate-400 inline" />
                <span>{config.destLocation.name || forecast.destName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadWeather(config, true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 transition disabled:opacity-50"
              title="Wetterdaten aktualisieren"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Aktualisieren</span>
            </button>
            <button
              type="button"
              onClick={openSettings}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white transition"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Einstellungen</span>
            </button>
          </div>
        </header>

        {errorMsg && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Tagesauswahl mit Warnsymbol links neben dem Kalendersymbol */}
        <section className="grid grid-cols-3 gap-2.5">
          {dayButtons.map((btn) => {
            const selected = dayOffset === btn.offset;
            return (
              <button
                key={btn.key}
                type="button"
                onClick={() => setDayOffset(btn.offset)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-xl border text-left transition ${
                  selected
                    ? 'bg-sky-600 border-sky-600 text-white shadow-xs'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <div>
                  <div className="text-xs font-semibold leading-tight">{btn.title}</div>
                  <div
                    className={`text-[11px] mt-0.5 ${
                      selected ? 'text-sky-100' : 'text-slate-500'
                    }`}
                  >
                    {btn.dateLabel}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {btn.hasAlert && (
                    <AlertTriangle
                      className={`w-4 h-4 ${
                        selected ? 'text-amber-200' : 'text-rose-600'
                      }`}
                    />
                  )}
                  <Calendar
                    className={`w-4 h-4 ${
                      selected ? 'text-white' : 'text-slate-400'
                    }`}
                  />
                </div>
              </button>
            );
          })}
        </section>

        {/* Vier bündige Warnkarten auf gleicher Höhe */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-stretch">
          {alertCards.map((card) => (
            <div
              key={card.id}
              className={`rounded-2xl border p-3 flex flex-col justify-between min-h-[96px] ${
                card.active
                  ? 'bg-rose-50 border-rose-300 text-rose-950'
                  : 'bg-white border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold leading-snug">{card.title}</span>
                <span
                  className={
                    card.active ? 'text-rose-600 shrink-0' : 'text-slate-400 shrink-0'
                  }
                >
                  {card.icon}
                </span>
              </div>
              <p
                className={`text-[11px] mt-2 leading-snug ${
                  card.active ? 'text-rose-800 font-medium' : 'text-slate-500'
                }`}
              >
                {card.detail}
              </p>
            </div>
          ))}
        </section>

        {/* Zwei kompakte Pendel-Infoboxen: Hinfahrt = Sky, Rückfahrt = Indigo */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-sky-50/70 border border-sky-200 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-sky-800 inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-500 inline-block" />
                Hinfahrt ({config.outboundStart}–{config.outboundEnd})
              </span>
              <span className="text-[11px] text-sky-700">
                Zielort ab {formatMinutesToTime(outSwitchMin)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span>
                Temp:{' '}
                <strong>
                  {outboundMetrics.minTemp !== null
                    ? `${outboundMetrics.minTemp.toFixed(1)}–${outboundMetrics.maxTemp.toFixed(1)} °C`
                    : '—'}
                </strong>
              </span>
              <span>
                Regen: <strong>{outboundMetrics.totalPrecip.toFixed(1)} mm</strong>
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span>
                Wind:{' '}
                <strong>
                  {outboundMetrics.maxWind !== null
                    ? `${outboundMetrics.maxWind.toFixed(0)} km/h (${getWindDirectionLabel(
                        outboundMetrics.avgWindDir
                      )})`
                    : '—'}
                </strong>
              </span>
              <span className="font-semibold text-sky-900">
                {outboundMetrics.relWind}
              </span>
            </div>
          </div>

          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-indigo-800 inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500 inline-block" />
                Rückfahrt ({config.returnStart}–{config.returnEnd})
              </span>
              <span className="text-[11px] text-indigo-700">
                Startort ab {formatMinutesToTime(retSwitchMin)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span>
                Temp:{' '}
                <strong>
                  {returnMetrics.minTemp !== null
                    ? `${returnMetrics.minTemp.toFixed(1)}–${returnMetrics.maxTemp.toFixed(1)} °C`
                    : '—'}
                </strong>
              </span>
              <span>
                Regen: <strong>{returnMetrics.totalPrecip.toFixed(1)} mm</strong>
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span>
                Wind:{' '}
                <strong>
                  {returnMetrics.maxWind !== null
                    ? `${returnMetrics.maxWind.toFixed(0)} km/h (${getWindDirectionLabel(
                        returnMetrics.avgWindDir
                      )})`
                    : '—'}
                </strong>
              </span>
              <span className="font-semibold text-indigo-900">
                {returnMetrics.relWind}
              </span>
            </div>
          </div>
        </section>

        {/* 24-Stunden-Grafik (00:00 - 24:00 Uhr) */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="space-y-2">
            <div>
              <h2 className="text-sm font-bold text-black" style={{ color: '#000000' }}>
                24-Stunden-Verlauf
              </h2>
              <p className="text-[11px] text-slate-500">
                Links (blau): Regenwahrsch. 0–100% / 5.0 mm/h / 40 km/h · Rechts: Temp {tempBounds.minT} bis {tempBounds.maxT} °C
              </p>
            </div>

            {/* Feste Position wie in Bild 1 – springt beim Entlangfahren nicht mehr */}
            <div className="w-fit max-w-full overflow-x-auto text-xs text-slate-700 bg-slate-100 px-3 py-1.5 rounded-lg h-8 flex items-center whitespace-nowrap">
              {activeHoverPoint ? (
                <span>
                  <strong>{activeHoverPoint.label}</strong> ·{' '}
                  <strong>{activeHoverPoint.temp.toFixed(1)} °C</strong> ·{' '}
                  {activeHoverPoint.windSpeed.toFixed(0)} km/h (
                  {getWindDirectionLabel(activeHoverPoint.windDirection)}
                  {activeHoverPoint.relWind ? ` · ${activeHoverPoint.relWind}` : ''}) ·{' '}
                  {activeHoverPoint.precip.toFixed(1)} mm/h (
                  <span className="text-blue-700 font-medium">
                    {activeHoverPoint.precipProb} %
                  </span>
                  )
                </span>
              ) : (
                <span>Stunde berühren oder antippen für Details</span>
              )}
            </div>
          </div>

          <div className="relative pl-14 pr-9 pt-2">
            {/* Linke Skala in Blau (Regenwahrscheinlichkeit % / Balken-Skala) */}
            <div className="h-44 flex flex-col justify-between text-[10px] font-medium text-blue-600 border-l border-b border-slate-200 pr-2 select-none">
              <div className="flex items-center justify-end -ml-14 w-13 pr-1">
                <span>100% (5.0)</span>
              </div>
              <div className="flex items-center justify-end -ml-14 w-13 pr-1">
                <span>50% (2.5)</span>
              </div>
              <div className="flex items-center justify-end -ml-14 w-13 pr-1">
                <span>0% (0.0)</span>
              </div>
            </div>

            {/* Rechte Skala (Temperatur °C) */}
            <div className="h-44 flex flex-col justify-between text-[10px] font-medium text-amber-600 -mt-44 ml-auto translate-x-9 w-8 text-right select-none pointer-events-none">
              <span>{tempBounds.maxT}°</span>
              <span>{Math.round((tempBounds.minT + tempBounds.maxT) / 2)}°</span>
              <span>{tempBounds.minT}°</span>
            </div>

            {/* Balken + Temperaturkurve + Regenwahrscheinlichkeits-Kurve */}
            <div className="relative grid grid-cols-24 gap-0.5 -mt-44 h-44 items-end px-0.5">
              <svg
                viewBox="0 0 240 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none z-10"
              >
                <polyline
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="2"
                  strokeDasharray="3 2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={precipProbPolylinePoints}
                />
                <polyline
                  fill="none"
                  stroke="#d97706"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={tempPolylinePoints}
                />
              </svg>

              {chartSeries.map((pt) => {
                const windPct = Math.min(100, Math.max(0, (pt.windSpeed / 40) * 100));
                const rainPct = Math.min(100, Math.max(0, (pt.precip / 5) * 100));
                const legBgClass =
                  pt.commuteLeg === 'outbound'
                    ? 'bg-sky-100/90'
                    : pt.commuteLeg === 'return'
                    ? 'bg-indigo-100/90'
                    : '';

                const windBarColorClass =
                  pt.commuteLeg && pt.relWind === 'Gegenwind'
                    ? 'bg-rose-300'
                    : pt.commuteLeg && pt.relWind === 'Rückenwind'
                    ? 'bg-emerald-300'
                    : 'bg-slate-400';

                return (
                  <div
                    key={pt.hour}
                    onMouseEnter={() => setHoveredHour(pt.hour)}
                    onClick={() => setHoveredHour(pt.hour)}
                    className={`h-full flex flex-col justify-end items-center gap-0.5 rounded-t cursor-pointer px-0.5 ${legBgClass} ${
                      hoveredHour === pt.hour ? 'ring-1 ring-slate-500' : ''
                    }`}
                  >
                    <div className="mb-auto pt-1 flex flex-col items-center">
                      {getWeatherIcon(pt.weatherCode, pt.isDay)}
                    </div>
                    <div className="w-full flex items-end justify-center gap-[1px] h-24">
                      <div
                        style={{ height: `${windPct}%` }}
                        className={`w-1/2 ${windBarColorClass} rounded-t-xs transition-colors`}
                        title={`Wind: ${pt.windSpeed} km/h${
                          pt.relWind ? ` (${pt.relWind})` : ''
                        }`}
                      />
                      <div
                        style={{ height: `${rainPct}%` }}
                        className="w-1/2 bg-sky-500 rounded-t-xs"
                        title={`Regen: ${pt.precip} mm/h (${pt.precipProb} %)`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-between text-[10px] text-slate-500 mt-1.5">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-200 border border-sky-400 inline-block" />
              Hinfahrt
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-200 border border-indigo-400 inline-block" />
              Rückfahrt
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-amber-600 inline-block" />
              Temperatur (°C)
            </span>
            <span className="inline-flex items-center gap-1.5 text-blue-700 font-medium">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-blue-600 inline-block" />
              Regenwahrscheinlichkeit (%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-300 inline-block" />
              Gegenwind (Pendeln)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-300 inline-block" />
              Rückenwind (Pendeln)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 inline-block" />
              Seitenwind / Sonst. Wind
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-500 inline-block" />
              Regenmenge (0–5.0 mm/h)
            </span>
          </div>
        </section>
      </div>

      {/* Einstellungsdialog */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">Einstellungen</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1 text-center">
                    Startort (PLZ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    placeholder="z. B. 71679"
                    value={draft.startLocation.query}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        startLocation: {
                          ...d.startLocation,
                          query: e.target.value.replace(/\D/g, '').slice(0, 5),
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-center text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1 text-center">
                    Zielort (PLZ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    placeholder="z. B. 71287"
                    value={draft.destLocation.query}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        destLocation: {
                          ...d.destLocation,
                          query: e.target.value.replace(/\D/g, '').slice(0, 5),
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-center text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-2.5 bg-sky-50/70 border border-sky-200 rounded-xl p-3">
                <div className="font-bold text-sky-900">Hinfahrt (Start → Ziel)</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Abfahrt
                    </label>
                    <input
                      type="time"
                      value={draft.outboundStart}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, outboundStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center inline-flex justify-center appearance-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Ankunft
                    </label>
                    <input
                      type="time"
                      value={draft.outboundEnd}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, outboundEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center inline-flex justify-center appearance-none"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 bg-indigo-50/70 border border-indigo-200 rounded-xl p-3">
                <div className="font-bold text-indigo-900">Rückfahrt (Ziel → Start)</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Abfahrt
                    </label>
                    <input
                      type="time"
                      value={draft.returnStart}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, returnStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center inline-flex justify-center appearance-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Ankunft
                    </label>
                    <input
                      type="time"
                      value={draft.returnEnd}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, returnEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center inline-flex justify-center appearance-none"
                    />
                  </div>
                </div>
              </div>

              {/* Warnschwellen für Kälte, Wind und Regen */}
              <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="font-bold text-slate-800">Warnschwellen</div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Kälte unter (°C)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={draft.coldThreshold}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, coldThreshold: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Wind ab (km/h)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={draft.windThreshold}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, windThreshold: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 text-center">
                      Regen ab (mm)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={draft.rainThreshold}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, rainThreshold: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Bodenfrost als reiner Ein-/Aus-Schalter */}
              <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div>
                  <div className="font-bold text-slate-800">Bodenfrostwarnung</div>
                  <div className="text-[11px] text-slate-500">
                    Kombinierte Einschätzung aus Temperatur, Wind, Bewölkung und Taupunkt
                  </div>
                </div>
                <label className="inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.groundFrostEnabled)}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, groundFrostEnabled: e.target.checked }))
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:bg-sky-600 relative transition">
                    <span
                      className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-transform ${
                        draft.groundFrostEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </div>
                </label>
              </div>

              {formError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs">
                  {formError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={resetDraftToDefault}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Standardwerte</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-100 text-slate-800 hover:bg-slate-200"
                  >
                    Abbrechen
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700"
                  >
                    Speichern
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
