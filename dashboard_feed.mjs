/* Pure overlay of OPERATOR-JOINT-DASHBOARD's citizen feed onto a base area pack.
   Never mutates basePack. Street coordinates in pack.json are [lon, lat]. */

import {createHash} from 'node:crypto';

const METRES_PER_DEG_LAT = 111320;
const STREET_ID_RE = /^osm-(\d+)-(\d+)-(\d+)$/;

function pointToSegmentMetres(lon, lat, a, b) {
    const cosLat = Math.cos((lat * Math.PI) / 180);
    const mx = METRES_PER_DEG_LAT * cosLat;
    const my = METRES_PER_DEG_LAT;
    const ax = (a[0] - lon) * mx;
    const ay = (a[1] - lat) * my;
    const bx = (b[0] - lon) * mx;
    const by = (b[1] - lat) * my;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const px = ax + t * dx;
    const py = ay + t * dy;
    return Math.hypot(px, py);
}

function polylineDistanceMetres(lon, lat, line) {
    if (!Array.isArray(line) || line.length === 0) return Infinity;
    if (line.length === 1) {
        const cosLat = Math.cos((lat * Math.PI) / 180);
        return Math.hypot((line[0][0] - lon) * METRES_PER_DEG_LAT * cosLat, (line[0][1] - lat) * METRES_PER_DEG_LAT);
    }
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
        const d = pointToSegmentMetres(lon, lat, line[i - 1], line[i]);
        if (d < best) best = d;
    }
    return best;
}

function statusFromFinding(finding) {
    if (finding.kind === 'road_clear') return 'open';
    if (finding.kind === 'road_narrow') return 'narrow';
    if (finding.kind === 'road_debris' || finding.kind === 'road_blocked') return 'blocked';
    if (typeof finding.free_width_m === 'number') {
        if (finding.free_width_m >= 3.5) return 'open';
        if (finding.free_width_m >= 2.5) return 'narrow';
        return 'blocked';
    }
    return 'blocked';
}

export function fireCirclePolygon(lon, lat, radiusM, steps = 32) {
    const cosLat = Math.cos((lat * Math.PI) / 180) || 1;
    const ring = [];
    for (let i = 0; i <= steps; i++) {
        const ang = (i / steps) * 2 * Math.PI;
        const dLat = (radiusM * Math.sin(ang)) / METRES_PER_DEG_LAT;
        const dLon = (radiusM * Math.cos(ang)) / (METRES_PER_DEG_LAT * cosLat);
        ring.push([Number((lon + dLon).toFixed(6)), Number((lat + dLat).toFixed(6))]);
    }
    return {type: 'Polygon', coordinates: [ring]};
}

export function mergeFeed(basePack, feed) {
    const baseStreets = basePack.streets || [];
    const streets = baseStreets.slice();
    const cloned = new Set();

    const byKey = new Map();
    for (let i = 0; i < baseStreets.length; i++) {
        const s = baseStreets[i];
        if (s.way != null && Array.isArray(s.ends) && s.ends.length === 2) {
            byKey.set(`${s.way}-${s.ends[0]}-${s.ends[1]}`, i);
            byKey.set(`${s.way}-${s.ends[1]}-${s.ends[0]}`, i);
        }
    }

    const editStreet = idx => {
        if (!cloned.has(idx)) {
            streets[idx] = {...streets[idx]};
            cloned.add(idx);
        }
        return streets[idx];
    };

    for (const finding of feed?.road_findings || []) {
        let idx;
        if (typeof finding.street_id === 'string') {
            const m = STREET_ID_RE.exec(finding.street_id);
            if (m) idx = byKey.get(`${m[1]}-${m[2]}-${m[3]}`);
        }
        if (idx === undefined && finding.place && typeof finding.place.lon === 'number' && typeof finding.place.lat === 'number') {
            let bestDist = 30;
            for (let i = 0; i < baseStreets.length; i++) {
                const d = polylineDistanceMetres(finding.place.lon, finding.place.lat, baseStreets[i].line);
                if (d <= bestDist) {
                    bestDist = d;
                    idx = i;
                }
            }
        }
        if (idx === undefined) continue;
        const st = editStreet(idx);
        st.status = statusFromFinding(finding);
        if (typeof finding.free_width_m === 'number') st.free_width_m = finding.free_width_m;
        if (finding.observed_at) st.observed_at = finding.observed_at;
        st.seen_by = 'drone';
        st.confirmed = finding.checked_by_person === true;
        if (st.confirmed && finding.observed_at) st.checked_at = finding.observed_at;
        else if (!st.confirmed) delete st.checked_at;
    }

    const handFireFeatures = [];
    for (const fire of feed?.fires || []) {
        if (fire.out_at) continue;
        if (typeof fire.lon !== 'number' || typeof fire.lat !== 'number' || typeof fire.radius_m !== 'number') continue;
        handFireFeatures.push({
            type: 'Feature',
            geometry: fireCirclePolygon(fire.lon, fire.lat, fire.radius_m),
            properties: {kind: 'fire_hand', id: fire.id || 'hand-fire'},
        });
        for (let i = 0; i < baseStreets.length; i++) {
            const d = polylineDistanceMetres(fire.lon, fire.lat, baseStreets[i].line);
            if (d <= fire.radius_m) {
                const st = editStreet(i);
                st.status = 'blocked';
                st.confirmed = true;
                st.seen_by = 'field_report';
                st.observed_at = fire.at;
                st.checked_at = fire.reported_at || fire.at;
                st.simulated = true;
            }
        }
    }

    let places = basePack.places || [];
    if (feed?.place_reports && Object.keys(feed.place_reports).length > 0) {
        places = places.map(p => {
            const rep = feed.place_reports[p.id];
            return rep ? {...p, report: {state: rep.state, reported_at: rep.reported_at}} : p;
        });
    }

    const existingHazards = basePack.hazards?.features || [];
    const hazards = existingHazards.length || handFireFeatures.length
        ? {type: 'FeatureCollection', features: [...existingHazards, ...handFireFeatures]}
        : undefined;

    const revision = createHash('sha256')
        .update(`${basePack.revision || ''}:${feed?.revision || ''}`)
        .digest('hex')
        .slice(0, 16);

    const merged = {
        ...basePack,
        streets,
        places,
        revision,
        generated_at: new Date().toISOString(),
    };

    if (hazards) merged.hazards = hazards;

    if (feed?.notice) {
        merged.notice = {
            issued_by: feed.notice.issued_by,
            issued_at: feed.notice.issued_at,
            text: feed.notice.text,
        };
    }

    return merged;
}
