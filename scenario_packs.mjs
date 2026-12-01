/* Builds citizen AreaPack (format 1) objects for all 3 Natural Shield scenarios:
   - defne    <-> hatay_quake         (Earthquake · Drone road model)
   - marmaris <-> marmaris_2022       (Wildfire   · Wildfire spread model)
   - thessaly <-> thessaly_flood_2023 (Flood      · Flood water model)

   Reads static scenario data from OPERATOR-JOINT-DASHBOARD/public/scenarios/ (cached in memory)
   and overlays live Hub feed state (clock_at, hand-marked fires, drone road findings, notices,
   place reports). Deterministic revisions only flip when actual map/routing state changes. */

import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';

import {mergeFeed} from './dashboard_feed.mjs';

const RESULT_AFTER_PASS_MS = 60_000;

const MARMARIS_NOTE = {
    en: 'Exercise safe point placed on an open road in Marmaris for the wildfire demonstration.',
    tr: 'Marmaris orman yangını tatbikatı için açık yol üzerinde konumlandırılmış güvenli nokta.',
    el: 'Ασφαλές σημείο άσκησης σε ανοιχτό δρόμο του Μαρμαρίς για την επίδειξη πυρκαγιάς.',
};

const THESSALY_NOTE = {
    en: 'Exercise safe point placed on high ground / open road for the Thessaly Storm Daniel flood demonstration.',
    tr: 'Teselya (Storm Daniel) sel tatbikatı için güvenli/açık yol üzerinde konumlandırılmış nokta.',
    el: 'Ασφαλές σημείο άσκησης σε ανοιχτό δρόμο για την επίδειξη πλημμύρας στη Θεσσαλία.',
};

const MARMARIS_PLACES = [
    {id: 'marmaris-ataturk-meydani', kind: 'assembly_point', name: 'Atatürk Meydanı Toplanma Alanı', lat: 36.85139, lon: 28.27341, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'power', 'accessible'], note: MARMARIS_NOTE},
    {id: 'marmaris-genclik-meydani', kind: 'assembly_point', name: '19 Mayıs Gençlik Meydanı', lat: 36.85475, lon: 28.27141, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'power', 'accessible'], note: MARMARIS_NOTE},
    {id: 'icmeler-cumhuriyet-meydani', kind: 'assembly_point', name: 'İçmeler Cumhuriyet Meydanı', lat: 36.80131, lon: 28.23135, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'medical', 'accessible'], note: MARMARIS_NOTE},
    {id: 'armutalan-tahliye-alani', kind: 'shelter', name: 'Armutalan Kültür Merkezi Barınma Alanı', lat: 36.86195, lon: 28.24638, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'shelter', 'power', 'accessible'], note: MARMARIS_NOTE},
    {id: 'beldibi-barinma-alani', kind: 'shelter', name: 'Beldibi Kapalı Pazar Barınma Alanı', lat: 36.86805, lon: 28.26829, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'shelter', 'accessible'], note: MARMARIS_NOTE},
    {id: 'hisaronu-tahliye-noktasi', kind: 'assembly_point', name: 'Hisarönü Tahliye Noktası', lat: 36.81371, lon: 28.13436, official: true, source: 'AFAD / Muğla Büyükşehir Belediyesi (tatbikat)', checked_on: '2026-11-15', facilities: ['water', 'accessible'], note: MARMARIS_NOTE},
    {id: 'marmaris-devlet-hastanesi', kind: 'hospital', name: 'Marmaris Devlet Hastanesi', lat: 36.86849, lon: 28.26416, official: true, emergency: true, source: 'Sağlık Bakanlığı (tatbikat)', checked_on: '2026-11-15', facilities: ['medical', 'power', 'accessible'], note: MARMARIS_NOTE},
    {id: 'ozel-ahu-hastanesi', kind: 'hospital', name: 'Özel Ahu Hastanesi', lat: 36.8535, lon: 28.25895, official: true, emergency: true, source: 'Sağlık Bakanlığı (tatbikat)', checked_on: '2026-11-15', facilities: ['medical', 'power', 'accessible'], note: MARMARIS_NOTE},
    {id: 'icmeler-asm', kind: 'clinic', name: 'İçmeler Aile Sağlığı Merkezi', lat: 36.80631, lon: 28.22918, official: true, source: 'Sağlık Bakanlığı (tatbikat)', checked_on: '2026-11-15', facilities: ['medical', 'accessible'], note: MARMARIS_NOTE},
];

const THESSALY_PLACES = [
    {id: 'karditsa-central-square', kind: 'assembly_point', name: 'Karditsa Central Square (Πλατεία Ελευθερίας)', lat: 39.36456, lon: 21.92123, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'karditsa-stadium-shelter', kind: 'shelter', name: 'Karditsa Municipal Stadium Shelter', lat: 39.36802, lon: 21.9286, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'shelter', 'medical', 'accessible'], note: THESSALY_NOTE},
    {id: 'sofades-evacuation-point', kind: 'assembly_point', name: 'Sofades Evacuation Assembly Point', lat: 39.33396, lon: 22.09574, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'shelter', 'accessible'], note: THESSALY_NOTE},
    {id: 'larissa-alcazar-assembly', kind: 'assembly_point', name: 'Larissa Alcazar Assembly Area', lat: 39.64444, lon: 22.41037, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'trikala-municipal-shelter', kind: 'shelter', name: 'Trikala Municipal Relief Shelter', lat: 39.55109, lon: 21.76098, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'shelter', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'mouzaki-town-shelter', kind: 'shelter', name: 'Mouzaki Emergency Shelter', lat: 39.42628, lon: 21.66531, official: true, source: 'Greek Civil Protection / Copernicus EMSR692 (exercise)', checked_on: '2026-11-28', facilities: ['water', 'shelter'], note: THESSALY_NOTE},
    {id: 'hospital-karditsa', kind: 'hospital', name: 'General Hospital of Karditsa', lat: 39.35186, lon: 21.90362, official: true, emergency: true, source: 'Greek Civil Protection / OSM (exercise)', checked_on: '2026-11-28', facilities: ['medical', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'hospital-larissa', kind: 'hospital', name: 'General Hospital of Larissa', lat: 39.64338, lon: 22.42327, official: true, emergency: true, source: 'Greek Civil Protection / OSM (exercise)', checked_on: '2026-11-28', facilities: ['medical', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'university-hospital-larissa', kind: 'hospital', name: 'University General Hospital of Larissa', lat: 39.61025, lon: 22.38458, official: true, emergency: true, source: 'Greek Civil Protection / OSM (exercise)', checked_on: '2026-11-28', facilities: ['medical', 'power', 'accessible'], note: THESSALY_NOTE},
    {id: 'hospital-trikala', kind: 'hospital', name: 'General Hospital of Trikala', lat: 39.5467, lon: 21.77084, official: true, emergency: true, source: 'Greek Civil Protection / OSM (exercise)', checked_on: '2026-11-28', facilities: ['medical', 'power', 'accessible'], note: THESSALY_NOTE},
];

const AREA_META = {
    marmaris: {
        scenario: 'marmaris_2022',
        area: {
            id: 'marmaris',
            name: {en: 'Marmaris (Wildfire)', tr: 'Marmaris (Orman Yangını)', el: 'Μαρμαρίς (Πυρκαγιά)'},
            hazard: 'wildfire',
            bbox: [36.74879, 27.98809, 36.9535, 28.3676],
        },
        focus_bbox: [36.795, 28.11, 36.885, 28.285],
        example_position: [28.19769, 36.83612],
        defaultNowMs: Date.parse('2022-06-24T01:00:00Z'),
        exercise: {
            en: 'Exercise. Marmaris 2022 wildfire replay showing satellite fire fronts, spread forecasts, and roads closed by the fire model. Prototype only.',
            tr: 'Tatbikat. Marmaris 2022 orman yangını canlandırması: uydu yangın cepheleri, yayılım tahmini ve yangın modelinin kapattığı yollar gösterilir. Prototiptir.',
            el: 'Άσκηση. Αναπαράσταση πυρκαγιάς Μαρμαρίς 2022 με δορυφορικά μέτωπα, πρόβλεψη εξάπλωσης και κλειστούς δρόμους. Πρωτότυπο.',
        },
        places: MARMARIS_PLACES,
        credits: ['Streets: (c) OpenStreetMap contributors, ODbL', 'Fire fronts: Copernicus / Natural Shield wildfire model'],
    },
    thessaly: {
        scenario: 'thessaly_flood_2023',
        area: {
            id: 'thessaly',
            name: {en: 'Thessaly (Flood)', tr: 'Teselya (Sel Baskını)', el: 'Θεσσαλία (Πλημμύρα)'},
            hazard: 'flood',
            bbox: [39.3084, 21.62706, 39.76486, 22.60649],
        },
        focus_bbox: [39.33, 21.85, 39.66, 22.45],
        example_position: [21.94011, 39.37396],
        defaultNowMs: Date.parse('2023-09-10T09:15:00Z'),
        exercise: {
            en: 'Exercise. Storm Daniel (Thessaly, Sep 2023) flood replay using Copernicus EMSR692 satellite water extents and closed roads. Prototype only.',
            tr: 'Tatbikat. Daniel Fırtınası (Teselya, Eylül 2023) sel canlandırması: Copernicus EMSR692 uydu su baskını alanları ve kapanan yollar gösterilir. Prototiptir.',
            el: 'Άσκηση. Αναπαράσταση πλημμύρας Daniel (Θεσσαλία, Σεπτ. 2023) με δορυφορικά δεδομένα Copernicus EMSR692 και κλειστούς δρόμους. Πρωτότυπο.',
        },
        places: THESSALY_PLACES,
        credits: ['Streets: (c) OpenStreetMap contributors, ODbL', 'Flood extents: Copernicus EMSR692'],
    },
};

const rawCache = new Map();
const generatedAtCache = new Map();

function readJson(filePath) {
    return JSON.parse(readFileSync(filePath, 'utf8'));
}

function passTime(flight, lon, lat) {
    if (!flight?.strips || !Array.isArray(flight.points)) return null;
    const k = Math.cos((lat * Math.PI) / 180);
    let best = null;
    let far = Infinity;
    for (let s = 0; s < flight.strips && 2 * s + 1 < flight.points.length; s++) {
        const a = flight.points[2 * s];
        const b = flight.points[2 * s + 1];
        const ax = (a.lon - lon) * k;
        const ay = a.lat - lat;
        const bx = (b.lon - lon) * k;
        const by = b.lat - lat;
        const dx = bx - ax;
        const dy = by - ay;
        const len = dx * dx + dy * dy;
        const share = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
        const d = (ax + share * dx) ** 2 + (ay + share * dy) ** 2;
        if (d < far) {
            far = d;
            best = Date.parse(a.at) + share * (Date.parse(b.at) - Date.parse(a.at));
        }
    }
    return best;
}

function timedByFlight(records, flights) {
    const flight = (flights || []).find(f => !f.synthetic && f.strips);
    if (!flight) return records;
    return records.map(r => {
        if (r.synthetic || r.drone !== 'Road Check' || !r.place) return r;
        const passed = passTime(flight, r.place.lon, r.place.lat);
        return passed === null ? r : {...r, observed_at: new Date(passed + RESULT_AFTER_PASS_MS).toISOString().replace('.000Z', 'Z')};
    });
}

function loadRawScenario(areaId, publicDir, scenariosDir) {
    const cacheKey = `${areaId}:${publicDir}:${scenariosDir}`;
    if (rawCache.has(cacheKey)) return rawCache.get(cacheKey);

    if (areaId === 'defne') {
        const packPath = path.join(publicDir, 'areas', 'defne', 'pack.json');
        if (!existsSync(packPath)) return null;
        const basePack = readJson(packPath);
        let timedFindings = null;
        const dfPath = scenariosDir ? path.join(scenariosDir, 'hatay_quake', 'drone_findings.json') : '';
        if (dfPath && existsSync(dfPath)) {
            const df = readJson(dfPath);
            timedFindings = timedByFlight(df.records || [], df.flights || []);
        }
        const entry = {kind: 'defne', basePack, timedFindings};
        rawCache.set(cacheKey, entry);
        return entry;
    }

    const meta = AREA_META[areaId];
    if (!meta || !scenariosDir) return null;
    const scDir = path.join(scenariosDir, meta.scenario);
    const streetsPath = path.join(scDir, 'street_access.geojson');
    if (!existsSync(streetsPath)) return null;

    const sa = readJson(streetsPath);
    const streetTemplates = (sa.features || []).map(f => {
        const p = f.properties || {};
        const validMs = p.valid_at ? Date.parse(p.valid_at) : 0;
        return {
            way: p.osm_way_id,
            ends: [p.u, p.v],
            kind: p.highway || 'residential',
            name: p.name || '',
            line: f.geometry?.coordinates || [],
            _rawStatus: p.status || 'open',
            _before: p.status_before || (p.valid_at ? 'open' : p.status || 'open'),
            _t: Number.isFinite(validMs) ? validMs : 0,
            _confirmed: Boolean(p.confirmed_by_operator),
            _observed: p.valid_at || p.observed_at || null,
        };
    });

    const firePath = path.join(scDir, 'firefront.geojson');
    const fireFeatures = existsSync(firePath)
        ? (readJson(firePath).features || []).map(f => ({
            ...f,
            _t: Date.parse(f.properties?.valid_at || ''),
        }))
        : [];

    const floodPath = path.join(scDir, 'flood_extent.geojson');
    const floodFeatures = existsSync(floodPath)
        ? (readJson(floodPath).features || []).map(f => ({
            ...f,
            _t: Date.parse(f.properties?.from || f.properties?.valid_at || ''),
        }))
        : [];

    const dronePath = path.join(scDir, 'drone_findings.json');
    const droneRecords = existsSync(dronePath) ? (readJson(dronePath).records || []) : [];

    const entry = {kind: 'scenario', meta, streetTemplates, fireFeatures, floodFeatures, droneRecords};
    rawCache.set(cacheKey, entry);
    return entry;
}

export function getAreas(publicDir, scenariosDir) {
    const areasPath = path.join(publicDir, 'areas.json');
    const baseAreas = existsSync(areasPath) ? readJson(areasPath) : [];
    const out = baseAreas.map(a => ({...a}));
    for (const id of ['marmaris', 'thessaly']) {
        const meta = AREA_META[id];
        const streetsPath = scenariosDir ? path.join(scenariosDir, meta.scenario, 'street_access.geojson') : '';
        if (streetsPath && existsSync(streetsPath) && !out.some(a => a.id === id)) {
            out.push({...meta.area, has_pack: true});
        }
    }
    return out;
}

function fireHazardsAt(fireFeatures, nowMs) {
    const out = [];
    const observed = fireFeatures.filter(f => f.properties?.kind === 'observed' && f._t <= nowMs);
    let addedObs = false;
    for (const f of observed) {
        const ot = f.properties?.observation_type;
        if (ot === 'burned_area' || ot === 'flame_front' || (ot === 'hotspots' && nowMs - f._t <= 12 * 3600_000)) {
            out.push({type: 'Feature', geometry: f.geometry, properties: {kind: 'fire_observed', id: f.properties?.id || String(f._t)}});
            addedObs = true;
        }
    }
    if (!addedObs && observed.length > 0) {
        const last = observed.reduce((a, b) => (b._t >= a._t ? b : a));
        out.push({type: 'Feature', geometry: last.geometry, properties: {kind: 'fire_observed', id: last.properties?.id || String(last._t)}});
    }

    const forecasts = fireFeatures
        .filter(f => f.properties?.kind === 'forecast' && f._t <= nowMs)
        .sort((a, b) => a._t - b._t);
    if (forecasts.length > 0) {
        const latest = forecasts[forecasts.length - 1];
        const horizonMs = (latest.properties?.horizon_hours || 24) * 3600_000;
        if (nowMs <= latest._t + horizonMs) {
            out.push({type: 'Feature', geometry: latest.geometry, properties: {kind: 'fire_forecast', id: latest.properties?.id || String(latest._t)}});
        }
    }
    return out;
}

function floodHazardsAt(floodFeatures, nowMs) {
    const newest = new Map();
    for (const f of floodFeatures) {
        if (!(f._t <= nowMs)) continue;
        const p = f.properties || {};
        const key = `${p.kind || 'observed'}|${p.group || ''}`;
        const prev = newest.get(key);
        if (!prev || prev._t < f._t) newest.set(key, f);
    }
    return [...newest.values()].map(f => ({
        type: 'Feature',
        geometry: f.geometry,
        properties: {
            kind: f.properties?.kind === 'forecast' ? 'flood_forecast' : 'flood_observed',
            id: f.properties?.id || `${f.properties?.group}-${f._t}`,
        },
    }));
}

function computeDeterministicRevision(areaId, pack, placeReports) {
    const hash = createHash('sha256');
    hash.update(areaId);
    hash.update('\0');
    for (let i = 0; i < pack.streets.length; i++) {
        const s = pack.streets[i];
        if (s.status !== 'no_data') {
            hash.update(`${i}:${s.status}:${s.confirmed ? 1 : 0};`);
        }
    }
    hash.update('\0');
    for (const h of pack.hazards?.features || []) {
        hash.update(`${h.properties?.kind}:${h.properties?.id};`);
    }
    hash.update('\0');
    hash.update(JSON.stringify(pack.notice || null));
    hash.update('\0');
    hash.update(JSON.stringify(placeReports || null));
    return hash.digest('hex').slice(0, 16);
}

function filterActiveFires(fires, nowMs) {
    return (fires || []).filter(f => {
        if (f.out_at) {
            if (nowMs === null) return false;
            const outMs = Date.parse(f.out_at);
            if (Number.isFinite(outMs) && outMs <= nowMs) return false;
        }
        if (nowMs !== null && f.at) {
            const atMs = Date.parse(f.at);
            if (Number.isFinite(atMs) && atMs > nowMs) return false;
        }
        return true;
    }).map(f => ({...f, out_at: null}));
}

export function buildAreaPack(areaId, feed, publicDir, scenariosDir) {
    const raw = loadRawScenario(areaId, publicDir, scenariosDir);
    if (!raw) return null;

    const liveClock = feed && typeof feed.clock_at === 'number' ? feed.clock_at : null;
    let basePack;
    let extraFindings = [];
    let effectiveNowMs = liveClock;

    if (raw.kind === 'defne') {
        if (liveClock !== null && raw.timedFindings) {
            const cleanStreets = raw.basePack.streets.map(s => {
                if (s.status === 'no_data') return s;
                return {way: s.way, ends: s.ends, kind: s.kind, name: s.name, line: s.line, status: 'no_data', confirmed: false, simulated: false};
            });
            basePack = {...raw.basePack, streets: cleanStreets};
            extraFindings = raw.timedFindings.filter(r => Date.parse(r.observed_at) <= liveClock);
        } else {
            basePack = raw.basePack;
        }
    } else {
        const {meta, streetTemplates, fireFeatures, floodFeatures, droneRecords} = raw;
        effectiveNowMs = liveClock !== null ? liveClock : meta.defaultNowMs;

        const streets = streetTemplates.map(s => {
            const active = s._t <= effectiveNowMs ? s._rawStatus : s._before;
            if (active === 'blocked') {
                return {way: s.way, ends: s.ends, kind: s.kind, name: s.name, line: s.line, status: 'blocked', confirmed: s._confirmed, seen_by: 'field_report', observed_at: s._observed, simulated: false};
            }
            if (active === 'special_access' || active === 'narrow') {
                return {way: s.way, ends: s.ends, kind: s.kind, name: s.name, line: s.line, status: 'narrow', confirmed: s._confirmed, seen_by: 'field_report', observed_at: s._observed, simulated: false};
            }
            return {way: s.way, ends: s.ends, kind: s.kind, name: s.name, line: s.line, status: 'no_data', confirmed: false, simulated: false};
        });

        const hazardFeatures = areaId === 'marmaris'
            ? fireHazardsAt(fireFeatures, effectiveNowMs)
            : floodHazardsAt(floodFeatures, effectiveNowMs);

        basePack = {
            format: 1,
            area: meta.area,
            focus_bbox: meta.focus_bbox,
            example_position: meta.example_position,
            revision: `${areaId}-base`,
            generated_at: new Date(effectiveNowMs).toISOString(),
            exercise: meta.exercise,
            simulated: false,
            streets,
            places: meta.places,
            hazards: {type: 'FeatureCollection', features: hazardFeatures},
            credits: meta.credits,
        };

        extraFindings = droneRecords.filter(r => Date.parse(r.observed_at) <= effectiveNowMs);
    }

    const activeFires = filterActiveFires(feed?.fires, effectiveNowMs);
    const combinedFeed = {
        ...(feed || {}),
        fires: activeFires,
        road_findings: [...extraFindings, ...(feed?.road_findings || [])],
    };

    const merged = mergeFeed(basePack, combinedFeed);

    let blocked = 0;
    let narrow = 0;
    for (const s of merged.streets) {
        if (s.status === 'blocked') blocked++;
        else if (s.status === 'narrow') narrow++;
    }

    merged.model_summary = {
        hazard: merged.area.hazard || 'earthquake',
        blocked,
        narrow,
        polygons: merged.hazards?.features?.length || 0,
        sim_time: effectiveNowMs !== null ? new Date(effectiveNowMs).toISOString() : null,
        live_clock: liveClock !== null,
    };

    const rev = computeDeterministicRevision(areaId, merged, feed?.place_reports);
    merged.revision = rev;

    const prevGen = generatedAtCache.get(areaId);
    if (prevGen && prevGen.rev === rev) {
        merged.generated_at = prevGen.at;
    } else {
        const nowIso = new Date().toISOString();
        generatedAtCache.set(areaId, {rev, at: nowIso});
        merged.generated_at = nowIso;
    }

    return merged;
}
