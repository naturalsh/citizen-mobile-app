/* Tests for overlaying OPERATOR-JOINT-DASHBOARD's citizen feed onto a base area pack.
   Run:  node --test tests/citizen/dashboard_feed.test.mjs
*/
import assert from 'node:assert/strict';
import test from 'node:test';

import {mergeFeed} from '../../dashboard_feed.mjs';

function samplePack() {
    return {
        format: 1,
        area: {id: 'defne', name: {en: 'Defne'}},
        revision: 'base000000000001',
        generated_at: '2026-11-26T12:00:00Z',
        streets: [
            {
                way: 100,
                ends: [1, 2],
                kind: 'residential',
                name: 'Near Street',
                line: [[36.1500, 36.2000], [36.1505, 36.2000]],
                status: 'no_data',
                confirmed: false,
                simulated: false,
            },
            {
                way: 200,
                ends: [2, 3],
                kind: 'residential',
                name: 'Debris Street',
                line: [[36.1600, 36.2100], [36.1605, 36.2100]],
                status: 'open',
                confirmed: true,
                simulated: false,
            },
            {
                way: 300,
                ends: [3, 4],
                kind: 'secondary',
                name: 'Far Street',
                line: [[36.2000, 36.2500], [36.2010, 36.2500]],
                status: 'no_data',
                confirmed: false,
                simulated: false,
            },
        ],
        places: [],
    };
}

test('debris finding blocks matched street, fire blocks nearby streets, notice copied, base pack untouched', () => {
    const base = samplePack();
    const baseSnapshot = JSON.stringify(base);

    const feed = {
        scenario: 'hatay_quake',
        revision: 'feed111122223333',
        road_findings: [
            {
                id: 'f1',
                street_id: 'osm-200-2-3',
                osm_way_id: 200,
                kind: 'road_debris',
                free_width_m: 1.2,
                observed_at: '2023-02-09T16:10:00Z',
                checked_by_person: true,
                place: {lon: 36.1602, lat: 36.2100},
            },
        ],
        fires: [
            {
                id: 'hand-fire-1',
                lon: 36.1502,
                lat: 36.2000,
                radius_m: 150,
                at: '2023-02-09T16:00:00Z',
                reported_at: '2026-12-01T10:00:00Z',
                out_at: null,
            },
        ],
        notice: {
            issued_by: 'Natural Shield operators',
            issued_at: '2026-12-01T10:05:00Z',
            text: {en: 'Avoid central Defne.'},
        },
    };

    const merged = mergeFeed(base, feed);

    assert.equal(JSON.stringify(base), baseSnapshot, 'base pack must not be mutated');
    assert.notEqual(merged.revision, base.revision);
    assert.equal(merged.revision.length, 16);

    assert.equal(merged.streets[0].status, 'blocked');
    assert.equal(merged.streets[0].confirmed, true);
    assert.equal(merged.streets[0].seen_by, 'field_report');
    assert.equal(merged.streets[0].simulated, true);

    assert.equal(merged.streets[1].status, 'blocked');
    assert.equal(merged.streets[1].confirmed, true);
    assert.equal(merged.streets[1].seen_by, 'drone');
    assert.equal(merged.streets[1].free_width_m, 1.2);

    assert.equal(merged.streets[2].status, 'no_data');
    assert.deepEqual(merged.notice, feed.notice);
});

test('a fire marked as out blocks nothing', () => {
    const base = samplePack();
    const feed = {
        scenario: 'hatay_quake',
        revision: 'feed999988887777',
        road_findings: [],
        fires: [
            {
                id: 'hand-fire-1',
                lon: 36.1502,
                lat: 36.2000,
                radius_m: 500,
                at: '2023-02-09T16:00:00Z',
                reported_at: '2026-12-01T10:00:00Z',
                out_at: '2023-02-09T17:00:00Z',
            },
        ],
        notice: null,
    };

    const merged = mergeFeed(base, feed);
    assert.equal(merged.streets[0].status, 'no_data');
    assert.equal(merged.streets[1].status, 'open');
    assert.equal(merged.streets[2].status, 'no_data');
    assert.equal(merged.notice, undefined);
});
