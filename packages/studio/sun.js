// Venviewer astronomy core. Generated from packages/web/src/lib/sky/ephemeris.ts
// SHA-256 fa42a3e771a738f663c80381b91313252edfcbbf7cfac90489479b124d762d9d
// The site-specific civil-clock and horizon calculations follow the core.
const DEG = Math.PI / 180;
const MS_PER_DAY = 86_400_000;
const JD_UNIX_EPOCH = 2_440_587.5;
const J2000 = 2_451_545.0;
const EARTH_RADIUS_KM = 6378.14;
const AU_KM = 149_597_870.7;
function normalise360(degrees) {
    const wrapped = degrees % 360;
    return wrapped < 0 ? wrapped + 360 : wrapped;
}
export function julianDay(date) {
    const ms = typeof date === "number" ? date : date.getTime();
    return ms / MS_PER_DAY + JD_UNIX_EPOCH;
}
export function deltaTSeconds(year) {
    return 69.2 + 0.15 * (year - 2025);
}
function julianEphemerisDay(date) {
    const ms = typeof date === "number" ? date : date.getTime();
    const year = new Date(ms).getUTCFullYear();
    return julianDay(ms) + deltaTSeconds(year) / 86_400;
}
function meanObliquity(T) {
    return 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
}
function nodeLongitude(T) {
    return 125.04452 - 1934.136261 * T;
}
function nutationInLongitude(T) {
    const omega = nodeLongitude(T) * DEG;
    const sunMean = (280.4665 + 36000.7698 * T) * DEG;
    return (-17.2 * Math.sin(omega) - 1.32 * Math.sin(2 * sunMean)) / 3600;
}
function nutationInObliquity(T) {
    const omega = nodeLongitude(T) * DEG;
    const sunMean = (280.4665 + 36000.7698 * T) * DEG;
    return (9.2 * Math.cos(omega) + 0.57 * Math.cos(2 * sunMean)) / 3600;
}
function greenwichSiderealTime(jd, T, obliquity) {
    const D = jd - J2000;
    const mean = 280.46061837 + 360.98564736629 * D + T * T * (0.000387933 - T / 38_710_000);
    return normalise360(mean + nutationInLongitude(T) * Math.cos(obliquity * DEG));
}
export function refraction(trueAltitude) {
    const at = (h)=>Math.max(0, 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG)) / 60;
    if (trueAltitude >= -1) return at(trueAltitude);
    if (trueAltitude <= -2) return 0;
    return at(-1) * (trueAltitude + 2);
}
function toHorizontal(rightAscension, declination, siderealDeg, observer) {
    const hourAngle = (siderealDeg + observer.longitude - rightAscension) * DEG;
    const phi = observer.latitude * DEG;
    const delta = declination * DEG;
    const sinAlt = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(hourAngle);
    const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt))) / DEG;
    const fromSouth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(phi) - Math.tan(delta) * Math.cos(phi)) / DEG;
    return {
        azimuth: normalise360(fromSouth + 180),
        altitude
    };
}
function eclipticToEquatorial(longitude, latitude, obliquity) {
    const l = longitude * DEG;
    const b = latitude * DEG;
    const e = obliquity * DEG;
    const rightAscension = normalise360(Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)) / DEG);
    const declination = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)) / DEG;
    return {
        rightAscension,
        declination
    };
}
function sunEcliptic(jde) {
    const T = (jde - J2000) / 36525;
    const L0 = normalise360(280.46646 + T * (36000.76983 + T * 0.0003032));
    const M = normalise360(357.52911 + T * (35999.05029 - T * 0.0001537));
    const e = 0.016708634 - T * (0.000042037 + T * 0.0000001267);
    const m = M * DEG;
    const centre = (1.914602 - T * (0.004817 + T * 0.000014)) * Math.sin(m) + (0.019993 - T * 0.000101) * Math.sin(2 * m) + 0.000289 * Math.sin(3 * m);
    const trueLongitude = L0 + centre;
    const anomaly = (M + centre) * DEG;
    const distanceAu = 1.000001018 * (1 - e * e) / (1 + e * Math.cos(anomaly));
    const omega = (125.04 - 1934.136 * T) * DEG;
    const longitude = normalise360(trueLongitude - 0.00569 - 0.00478 * Math.sin(omega));
    const obliquity = meanObliquity(T) + 0.00256 * Math.cos(omega);
    return {
        longitude,
        distanceAu,
        obliquity
    };
}
export function sunEquatorial(date) {
    const sun = sunEcliptic(julianEphemerisDay(date));
    return {
        ...eclipticToEquatorial(sun.longitude, 0, sun.obliquity),
        longitude: sun.longitude,
        distanceAu: sun.distanceAu
    };
}
export function sunPosition(date, observer) {
    const jd = julianDay(date);
    const sun = sunEcliptic(julianEphemerisDay(date));
    const { rightAscension, declination } = eclipticToEquatorial(sun.longitude, 0, sun.obliquity);
    const T = (jd - J2000) / 36525;
    const geometric = toHorizontal(rightAscension, declination, greenwichSiderealTime(jd, T, sun.obliquity), observer);
    return {
        azimuth: geometric.azimuth,
        altitude: geometric.altitude + refraction(geometric.altitude),
        trueAltitude: geometric.altitude,
        distanceAu: sun.distanceAu,
        longitude: sun.longitude
    };
}
const MOON_LONGITUDE_DISTANCE = [
    [
        0,
        0,
        1,
        0,
        6288774,
        -20905355
    ],
    [
        2,
        0,
        -1,
        0,
        1274027,
        -3699111
    ],
    [
        2,
        0,
        0,
        0,
        658314,
        -2955968
    ],
    [
        0,
        0,
        2,
        0,
        213618,
        -569925
    ],
    [
        0,
        1,
        0,
        0,
        -185116,
        48888
    ],
    [
        0,
        0,
        0,
        2,
        -114332,
        -3149
    ],
    [
        2,
        0,
        -2,
        0,
        58793,
        246158
    ],
    [
        2,
        -1,
        -1,
        0,
        57066,
        -152138
    ],
    [
        2,
        0,
        1,
        0,
        53322,
        -170733
    ],
    [
        2,
        -1,
        0,
        0,
        45758,
        -204586
    ],
    [
        0,
        1,
        -1,
        0,
        -40923,
        -129620
    ],
    [
        1,
        0,
        0,
        0,
        -34720,
        108743
    ],
    [
        0,
        1,
        1,
        0,
        -30383,
        104755
    ],
    [
        2,
        0,
        0,
        -2,
        15327,
        10321
    ],
    [
        0,
        0,
        1,
        2,
        -12528,
        0
    ],
    [
        0,
        0,
        1,
        -2,
        10980,
        79661
    ],
    [
        4,
        0,
        -1,
        0,
        10675,
        -34782
    ],
    [
        0,
        0,
        3,
        0,
        10034,
        -23210
    ],
    [
        4,
        0,
        -2,
        0,
        8548,
        -21636
    ],
    [
        2,
        1,
        -1,
        0,
        -7888,
        24208
    ],
    [
        2,
        1,
        0,
        0,
        -6766,
        30824
    ],
    [
        1,
        0,
        -1,
        0,
        -5163,
        -8379
    ],
    [
        1,
        1,
        0,
        0,
        4987,
        -16675
    ],
    [
        2,
        -1,
        1,
        0,
        4036,
        -12831
    ],
    [
        2,
        0,
        2,
        0,
        3994,
        -10445
    ],
    [
        4,
        0,
        0,
        0,
        3861,
        -11650
    ],
    [
        2,
        0,
        -3,
        0,
        3665,
        14403
    ],
    [
        0,
        1,
        -2,
        0,
        -2689,
        -7003
    ],
    [
        2,
        0,
        -1,
        2,
        -2602,
        0
    ],
    [
        2,
        -1,
        -2,
        0,
        2390,
        10056
    ],
    [
        1,
        0,
        1,
        0,
        -2348,
        6322
    ],
    [
        2,
        -2,
        0,
        0,
        2236,
        -9884
    ],
    [
        0,
        1,
        2,
        0,
        -2120,
        5751
    ],
    [
        0,
        2,
        0,
        0,
        -2069,
        0
    ],
    [
        2,
        -2,
        -1,
        0,
        2048,
        -4950
    ],
    [
        2,
        0,
        1,
        -2,
        -1773,
        4130
    ],
    [
        2,
        0,
        0,
        2,
        -1595,
        0
    ],
    [
        4,
        -1,
        -1,
        0,
        1215,
        -3958
    ],
    [
        0,
        0,
        2,
        2,
        -1110,
        0
    ],
    [
        3,
        0,
        -1,
        0,
        -892,
        3258
    ],
    [
        2,
        1,
        1,
        0,
        -810,
        2616
    ],
    [
        4,
        -1,
        -2,
        0,
        759,
        -1897
    ],
    [
        0,
        2,
        -1,
        0,
        -713,
        -2117
    ],
    [
        2,
        2,
        -1,
        0,
        -700,
        2354
    ],
    [
        2,
        1,
        -2,
        0,
        691,
        0
    ],
    [
        2,
        -1,
        0,
        -2,
        596,
        0
    ],
    [
        4,
        0,
        1,
        0,
        549,
        -1423
    ],
    [
        0,
        0,
        4,
        0,
        537,
        -1117
    ],
    [
        4,
        -1,
        0,
        0,
        520,
        -1571
    ],
    [
        1,
        0,
        -2,
        0,
        -487,
        -1739
    ]
];
const MOON_LATITUDE = [
    [
        0,
        0,
        0,
        1,
        5128122
    ],
    [
        0,
        0,
        1,
        1,
        280602
    ],
    [
        0,
        0,
        1,
        -1,
        277693
    ],
    [
        2,
        0,
        0,
        -1,
        173237
    ],
    [
        2,
        0,
        -1,
        1,
        55413
    ],
    [
        2,
        0,
        -1,
        -1,
        46271
    ],
    [
        2,
        0,
        0,
        1,
        32573
    ],
    [
        0,
        0,
        2,
        1,
        17198
    ],
    [
        2,
        0,
        1,
        -1,
        9266
    ],
    [
        0,
        0,
        2,
        -1,
        8822
    ],
    [
        2,
        -1,
        0,
        -1,
        8216
    ],
    [
        2,
        0,
        -2,
        -1,
        4324
    ],
    [
        2,
        0,
        1,
        1,
        4200
    ],
    [
        2,
        1,
        0,
        -1,
        -3359
    ],
    [
        2,
        -1,
        -1,
        1,
        2463
    ],
    [
        2,
        -1,
        0,
        1,
        2211
    ],
    [
        2,
        -1,
        -1,
        -1,
        2065
    ],
    [
        0,
        1,
        -1,
        -1,
        -1870
    ],
    [
        4,
        0,
        -1,
        -1,
        1828
    ],
    [
        0,
        1,
        0,
        1,
        -1794
    ],
    [
        0,
        0,
        0,
        3,
        -1749
    ],
    [
        0,
        1,
        -1,
        1,
        -1565
    ],
    [
        1,
        0,
        0,
        1,
        -1491
    ],
    [
        0,
        1,
        1,
        1,
        -1475
    ],
    [
        0,
        1,
        1,
        -1,
        -1410
    ],
    [
        0,
        1,
        0,
        -1,
        -1344
    ],
    [
        1,
        0,
        0,
        -1,
        -1335
    ],
    [
        0,
        0,
        3,
        1,
        1107
    ],
    [
        4,
        0,
        0,
        -1,
        1021
    ],
    [
        4,
        0,
        -1,
        1,
        833
    ]
];
function moonGeocentric(jde) {
    const T = (jde - J2000) / 36525;
    const Lp = normalise360(218.3164477 + T * (481267.88123421 + T * (-0.0015786 + T * (1 / 538841 - T / 65194000))));
    const D = normalise360(297.8501921 + T * (445267.1114034 + T * (-0.0018819 + T * (1 / 545868 - T / 113065000))));
    const M = normalise360(357.5291092 + T * (35999.0502909 + T * (-0.0001536 + T / 24490000)));
    const Mp = normalise360(134.9633964 + T * (477198.8675055 + T * (0.0087414 + T * (1 / 69699 - T / 14712000))));
    const F = normalise360(93.272095 + T * (483202.0175233 + T * (-0.0036539 + T * (-1 / 3526000 + T / 863310000))));
    const A1 = normalise360(119.75 + 131.849 * T) * DEG;
    const A2 = normalise360(53.09 + 479264.29 * T) * DEG;
    const A3 = normalise360(313.45 + 481266.484 * T) * DEG;
    const E = 1 - T * (0.002516 + T * 0.0000074);
    let sumL = 0;
    let sumR = 0;
    for (const [d, m, mp, f, l, r] of MOON_LONGITUDE_DISTANCE){
        const argument = (d * D + m * M + mp * Mp + f * F) * DEG;
        const scale = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
        sumL += l * scale * Math.sin(argument);
        sumR += r * scale * Math.cos(argument);
    }
    let sumB = 0;
    for (const [d, m, mp, f, b] of MOON_LATITUDE){
        const argument = (d * D + m * M + mp * Mp + f * F) * DEG;
        const scale = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
        sumB += b * scale * Math.sin(argument);
    }
    const lp = Lp * DEG;
    const f = F * DEG;
    const mp = Mp * DEG;
    sumL += 3958 * Math.sin(A1) + 1962 * Math.sin(lp - f) + 318 * Math.sin(A2);
    sumB += -2235 * Math.sin(lp) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - f) + 175 * Math.sin(A1 + f) + 127 * Math.sin(lp - mp) - 115 * Math.sin(lp + mp);
    return {
        longitude: normalise360(Lp + sumL / 1_000_000 + nutationInLongitude(T)),
        latitude: sumB / 1_000_000,
        distanceKm: 385000.56 + sumR / 1000,
        obliquity: meanObliquity(T) + nutationInObliquity(T)
    };
}
export function moonEcliptic(date) {
    const moon = moonGeocentric(julianEphemerisDay(date));
    return {
        ...moon,
        ...eclipticToEquatorial(moon.longitude, moon.latitude, moon.obliquity)
    };
}
function moonPhase(moon, sun) {
    const elongation = Math.acos(Math.max(-1, Math.min(1, Math.cos(moon.latitude * DEG) * Math.cos((moon.longitude - sun.longitude) * DEG))));
    const sunKm = sun.distanceAu * AU_KM;
    const phaseAngle = Math.atan2(sunKm * Math.sin(elongation), moon.distanceKm - sunKm * Math.cos(elongation));
    return {
        illuminated: (1 + Math.cos(phaseAngle)) / 2,
        waxing: normalise360(moon.longitude - sun.longitude) < 180
    };
}
export function moonIllumination(date) {
    const jde = julianEphemerisDay(date);
    return moonPhase(moonGeocentric(jde), sunEcliptic(jde));
}
export function moonPosition(date, observer) {
    const jd = julianDay(date);
    const jde = julianEphemerisDay(date);
    const moon = moonGeocentric(jde);
    const { rightAscension, declination } = eclipticToEquatorial(moon.longitude, moon.latitude, moon.obliquity);
    const T = (jd - J2000) / 36525;
    const geocentric = toHorizontal(rightAscension, declination, greenwichSiderealTime(jd, T, moon.obliquity), observer);
    const parallax = Math.asin(EARTH_RADIUS_KM / moon.distanceKm) / DEG;
    const topocentric = geocentric.altitude - parallax * Math.cos(geocentric.altitude * DEG);
    const phase = moonPhase(moon, sunEcliptic(jde));
    return {
        azimuth: geocentric.azimuth,
        altitude: topocentric + refraction(topocentric),
        trueAltitude: topocentric,
        distanceKm: moon.distanceKm,
        illuminated: phase.illuminated,
        waxing: phase.waxing
    };
}
export const SUN_EVENT_ALTITUDE = {
    horizon: -0.8333,
    golden: 6,
    civil: -6,
    nautical: -12,
    astronomical: -18
};

// Trades Hall Glasgow, measured orientation from hall-site.ts. The Glassford
// Street frontage (−Z) bears 101.1° true. Compass bearings increase clockwise.
export const site = Object.freeze({latitude: 55.8593, longitude: -4.2491, bearing: 101.1})
function modelDirection({azimuth, altitude}) {
  const a=(azimuth-site.bearing-90)*DEG, el=altitude*DEG
  return [Math.cos(el)*Math.cos(a), Math.sin(el), Math.cos(el)*Math.sin(a)]
}

// Interpret wall times in Glasgow, regardless of the computer's time zone.
// Use the browser's IANA rules, including the two occurrences of autumn 01:xx.
const minute=60000, hour=60*minute
const localClock=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Europe/London',calendar:'gregory',numberingSystem:'latn',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
})
function localStamp(ms) {
  const parts={}
  for (const {type,value} of localClock.formatToParts(ms)) {
    if (type!=='literal') parts[type]=Number(value)
  }
  return Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute)
}
function error(code,message) {return Object.assign(new RangeError(message),{code})}
function parseDate(date) {
  if (typeof date!=='string'||!/^20\d\d-\d\d-\d\d$/.test(date)) throw error('DATE','Choose a date from 2000 to 2099.')
  const day=Date.parse(date+'T00:00:00Z')
  if (!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==date) throw error('DATE','Choose a valid calendar date.')
  return day
}
function instant(day,minutes,fold) {
  if (!Number.isInteger(minutes)||minutes<0||minutes>=1440) throw error('TIME','Choose a time from 00:00 to 23:59.')
  if (fold!==0&&fold!==1) throw error('FOLD','Select the first or second occurrence of this time.')
  const wall=day+minutes*minute
  const bst=localStamp(wall-hour)===wall
  const gmt=localStamp(wall)===wall
  if (!bst&&!gmt) throw error('GAP','The clocks go forward in Glasgow. Choose a time before 01:00 or from 02:00 onwards.')
  const ambiguous=bst&&gmt
  const summer=bst&&(!gmt||fold===0)
  return {utcMs:wall-(summer?hour:0), ambiguous, fold:ambiguous?fold:0, zone:summer?'BST':'GMT'}
}

export function londonNow(ms=Date.now()) {
  const wall=localStamp(ms), date=new Date(wall).toISOString().slice(0,10)
  const day=parseDate(date), minutes=(wall-day)/minute
  const fold=instant(day,minutes,0).utcMs===Math.floor(ms/minute)*minute?0:1
  return {date,minutes,fold}
}
export function todayLondon(){return londonNow().date}

// At this latitude even the shortest day reaches +6°, and even midsummer
// drops below −6°. Bracket each crossing in UTC and convert *that instant*
// to local time. The offset at midnight can differ on clock change days.
// Upper-limb sunrise/set and civil twilight use the USNO conventions.
// The −4° to +6° range is a photographic choice, not a fixed duration.
const days=new Map()
function almanac(day) {
  if (days.has(day)) return days.get(day)
  function find(lo,hi,after) {
    while (hi-lo>50) {
      const t=(lo+hi)/2
      if (after(sunPosition(t,site))) hi=t
      else lo=t
    }
    return (lo+hi)/2
  }
  const noon=find(day+11*hour,day+14*hour,p=>p.azimuth>=180)
  const rise=h=>find(day,noon,p=>p.trueAltitude>=h)
  const set=h=>find(noon,day+MS_PER_DAY,p=>p.trueAltitude<=h)
  const clock=t=>(localStamp(Math.round(t/minute)*minute)-day)/minute
  const {civil,golden,horizon}=SUN_EVENT_ALTITUDE
  const times={
    dawn:clock(rise(civil)), morningStart:clock(rise(-4)), sunrise:clock(rise(horizon)),
    morningEnd:clock(rise(golden)), noon:clock(noon), eveningStart:clock(set(golden)),
    sunset:clock(set(horizon)), eveningEnd:clock(set(-4)), dusk:clock(set(civil))
  }
  if (days.size>=32) days.delete(days.keys().next().value)
  days.set(day,times)
  return times
}

/** Glasgow civil date and whole minute of day. Use fold 1 for the second
 * occurrence of a repeated autumn minute. Times returned in local minutes.
 * Altitude and azimuth in degrees. Directions are toward the light source. */
export function sunAt(date,minutes,fold=0) {
  const day=parseDate(date)
  const when=instant(day,minutes,fold)
  const sun=sunPosition(when.utcMs,site), moon=moonPosition(when.utcMs,site)
  return {
    date, minutes, ...when, ...almanac(day),
    altitude:sun.altitude, geometric:sun.trueAltitude, azimuth:sun.azimuth, distanceAu:sun.distanceAu,
    isDay:sun.trueAltitude>=SUN_EVENT_ALTITUDE.horizon, direction:modelDirection(sun),
    moon:{...moon,direction:modelDirection(moon)}
  }
}

