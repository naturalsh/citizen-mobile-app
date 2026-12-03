#!/usr/bin/env node
/* Standalone mobile-ready server for the Nature Shield Citizen App.
   - Serves citizen_app/ at /app/ (and redirects / -> /app/)
   - Injects the app file manifest & content hash into /app/sw.js for offline PWA caching
   - Applies the exact same strict Content-Security-Policy & privacy headers as drone_vision/service.py
   - Serves /public/ from the bundled local snapshot (public/), OR proxies /public/ to a live
     drone-vision backend when --api <url> or DRONE_VISION_API=<url> is set
   - Optionally overlays OPERATOR-JOINT-DASHBOARD's citizen feed onto mapped area packs when
     --hub <url> or DASHBOARD_HUB_URL=<url> is set (areas via DASHBOARD_AREAS, default defne:hatay_quake)
   - Binds to 0.0.0.0 by default so phones on the same Wi-Fi can open it directly
*/

import {createHash, createHmac, randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createReadStream, existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import http from 'node:http';
import {networkInterfaces} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {buildAreaPack, getAreas} from './scenario_packs.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(ROOT, 'citizen_app');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SCENARIOS_DIR = process.env.DASHBOARD_SCENARIOS_DIR || path.resolve(ROOT, '..', 'OPERATOR-JOINT-DASHBOARD', 'public', 'scenarios');

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.pbf': 'application/x-protobuf',
    '.ico': 'image/x-icon',
};

const CITIZEN_HEADERS = {
    'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; child-src blob:; " +
        "connect-src 'self' wss: https:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(self)',
    'Cache-Control': 'no-cache',
};

/* The voice agent comes from the Voice_Agents repository next to this one (one source, one .env);
   the embedded voice_agents/ copy is only the fallback when that repository is not checked out.
   VOICE_AGENTS_DIR overrides both. */
function findVoiceAgentsDir(root = ROOT, env = process.env) {
    const candidates = [
        env.VOICE_AGENTS_DIR,
        path.resolve(root, '..', 'Voice_Agents'),
        path.resolve(root, '..', 'Voice_Agents_Hackathon'), // folder name used by START_LOCALLY.md
        path.join(root, 'voice_agents'),
    ].filter(Boolean);
    return candidates.find(dir => existsSync(path.join(dir, 'voice', 'agent.py'))) || path.join(root, 'voice_agents');
}

const VOICE_AGENTS_DIR = findVoiceAgentsDir();

function loadDotEnv(filePath) {
    const env = {};
    if (!existsSync(filePath)) return env;
    for (const raw of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        env[key] = val;
    }
    return env;
}

function base64url(input) {
    return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

const VOICE_LANGS = new Set(['el', 'tr', 'en', 'fr']);

function createLiveKitToken({apiKey, apiSecret, identity, roomName, attributes = {}, ttlSeconds = 3600}) {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({alg: 'HS256', typ: 'JWT'}));
    const payload = base64url(JSON.stringify({
        iss: apiKey,
        sub: identity,
        nbf: now - 5,
        exp: now + ttlSeconds,
        jti: identity,
        // Participant attributes the agent sees on join; `lang` = the language the caller chose in the app.
        ...(Object.keys(attributes).length ? {attributes} : {}),
        video: {
            roomJoin: true,
            room: roomName,
            canPublish: true,
            canSubscribe: true,
            canPublishData: true,
        },
    }));
    const sig = createHmac('sha256', apiSecret)
        .update(`${header}.${payload}`)
        .digest('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
    return `${header}.${payload}.${sig}`;
}

function parseAreaMap(raw) {
    const map = new Map();
    for (const pair of (raw || '').split(',')) {
        const idx = pair.indexOf(':');
        if (idx === -1) continue;
        const area = pair.slice(0, idx).trim();
        const scenario = pair.slice(idx + 1).trim();
        if (area && scenario) map.set(area, scenario);
    }
    return map;
}

function parseArgs(argv) {
    let port = Number(process.env.PORT || 3000);
    let host = process.env.HOST || '0.0.0.0';
    let api = process.env.DRONE_VISION_API || '';
    let hub = process.env.DASHBOARD_HUB_URL ?? 'http://127.0.0.1:8020';
    const dashboardAreas = parseAreaMap(process.env.DASHBOARD_AREAS || 'defne:hatay_quake,marmaris:marmaris_2022,thessaly:thessaly_flood_2023');
    let withVoice = false;
    for (let i = 2; i < argv.length; i++) {
        if ((argv[i] === '--port' || argv[i] === '-p') && argv[i + 1]) port = Number(argv[++i]);
        else if (argv[i] === '--host' && argv[i + 1]) host = argv[++i];
        else if (argv[i] === '--api' && argv[i + 1]) api = argv[++i];
        else if (argv[i] === '--hub' && argv[i + 1]) hub = argv[++i];
        else if (argv[i] === '--with-voice') withVoice = true;
    }
    const cleanHub = hub === 'off' || hub === 'none' ? '' : hub.replace(/\/+$/, '');
    return {port, host, api: api.replace(/\/+$/, ''), hub: cleanHub, dashboardAreas, withVoice};
}

function citizenShell(folder) {
    const files = [];
    const hash = createHash('sha256');
    function walk(dir) {
        const entries = readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else {
                const rel = path.relative(folder, full).split(path.sep).join('/');
                if (entry.name.endsWith('.md') || entry.name.endsWith('.txt') || rel === 'sw.js' || rel === 'package.json') continue;
                const fileDigest = createHash('sha256').update(readFileSync(full)).digest();
                hash.update(Buffer.from(`${rel}\0`));
                hash.update(fileDigest);
                files.push(rel === 'index.html' ? './' : rel);
            }
        }
    }
    walk(folder);
    return {files, version: hash.digest('hex').slice(0, 16)};
}

function safePath(baseDir, urlPath) {
    const clean = decodeURIComponent(urlPath).replace(/^\/+/, '');
    const resolved = path.resolve(baseDir, clean);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) return null;
    return resolved;
}

function sendFile(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
        ...CITIZEN_HEADERS,
        'Content-Type': MIME[ext] || 'application/octet-stream',
    });
    createReadStream(filePath).pipe(res);
}

async function proxyPublic(req, res, apiBase, urlPath) {
    try {
        const upstream = await fetch(`${apiBase}${urlPath}`, {headers: {Accept: 'application/json'}});
        const body = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, {
            ...CITIZEN_HEADERS,
            'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        });
        res.end(body);
    } catch (err) {
        res.writeHead(502, {...CITIZEN_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify({error: 'Upstream drone-vision API unreachable', detail: String(err.message || err)}));
    }
}

function lanAddresses() {
    const out = [];
    for (const iface of Object.values(networkInterfaces())) {
        for (const info of iface || []) {
            if (info.family === 'IPv4' && !info.internal) out.push(info.address);
        }
    }
    return out;
}

const {port, host, api, hub, dashboardAreas, withVoice} = parseArgs(process.argv);

const FEED_TTL_MS = 750;
const feedCache = new Map();
const mergedPackCache = new Map();

async function getFeed(scenario) {
    if (!hub) return null;
    const now = Date.now();
    const cached = feedCache.get(scenario);
    if (cached && now - cached.at < FEED_TTL_MS) return cached.feed;
    try {
        const res = await fetch(`${hub}/api/citizen/${encodeURIComponent(scenario)}`, {
            headers: {Accept: 'application/json'},
            signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) {
            feedCache.set(scenario, {at: now, feed: null});
            return null;
        }
        const feed = await res.json();
        feedCache.set(scenario, {at: now, feed});
        return feed;
    } catch {
        feedCache.set(scenario, {at: now, feed: null});
        return null;
    }
}

function getMergedPack(area, feed) {
    const key = `${area}:${feed ? feed.revision : 'offline'}`;
    const cached = mergedPackCache.get(area);
    if (cached && cached.key === key) return cached.pack;
    const pack = buildAreaPack(area, feed, PUBLIC_DIR, SCENARIOS_DIR);
    if (pack) mergedPackCache.set(area, {key, pack});
    return pack;
}

if (withVoice) {
    const child = spawn('bash', [path.join(ROOT, 'scripts', 'start-voice-agent.sh')], {
        cwd: ROOT,
        env: {...process.env, VOICE_AGENTS_DIR},
        stdio: 'inherit',
    });
    process.on('exit', () => child.kill('SIGTERM'));
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/api/voice/token' && (req.method === 'GET' || req.method === 'POST')) {
        const vaEnv = loadDotEnv(path.join(VOICE_AGENTS_DIR, '.env'));
        const livekitUrl = process.env.LIVEKIT_URL || vaEnv.LIVEKIT_URL || '';
        const apiKey = process.env.LIVEKIT_API_KEY || vaEnv.LIVEKIT_API_KEY || '';
        const apiSecret = process.env.LIVEKIT_API_SECRET || vaEnv.LIVEKIT_API_SECRET || '';
        if (!livekitUrl || !apiKey || !apiSecret) {
            res.writeHead(500, {...CITIZEN_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
            return res.end(JSON.stringify({error: `LiveKit credentials not configured in ${path.relative(ROOT, path.join(VOICE_AGENTS_DIR, '.env'))}`}));
        }
        const identity = `citizen-${randomBytes(4).toString('hex')}`;
        const room = `citizen-112-${Date.now()}-${randomBytes(3).toString('hex')}`;
        const lang = String(url.searchParams.get('lang') || '').toLowerCase();
        const attributes = VOICE_LANGS.has(lang) ? {lang} : {};
        const token = createLiveKitToken({apiKey, apiSecret, identity, roomName: room, attributes});
        res.writeHead(200, {...CITIZEN_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
        return res.end(JSON.stringify({url: livekitUrl, token, room, identity}));
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, {...CITIZEN_HEADERS, 'Content-Type': 'text/plain; charset=utf-8'});
        return res.end('Method Not Allowed');
    }

    if (pathname === '/' || pathname === '/app') {
        res.writeHead(302, {Location: `/app/${url.search}`});
        return res.end();
    }

    if (pathname === '/app/sw.js') {
        const swPath = path.join(APP_DIR, 'sw.js');
        if (!existsSync(swPath)) {
            res.writeHead(404, CITIZEN_HEADERS);
            return res.end('sw.js not found');
        }
        const {files, version} = citizenShell(APP_DIR);
        const script = readFileSync(swPath, 'utf8')
            .replace('/*FILES*/[]', JSON.stringify(files))
            .replace('/*VERSION*/', version);
        res.writeHead(200, {...CITIZEN_HEADERS, 'Content-Type': 'text/javascript; charset=utf-8'});
        return res.end(script);
    }

    if (pathname.startsWith('/app/')) {
        let rel = pathname.slice('/app/'.length);
        if (!rel || rel.endsWith('/')) rel += 'index.html';
        const filePath = safePath(APP_DIR, rel);
        if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
            res.writeHead(404, CITIZEN_HEADERS);
            return res.end('Not found');
        }
        return sendFile(res, filePath);
    }

    if (pathname.startsWith('/public/')) {
        if (!api && pathname === '/public/areas.json') {
            const areas = getAreas(PUBLIC_DIR, SCENARIOS_DIR);
            res.writeHead(200, {...CITIZEN_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
            return res.end(JSON.stringify(areas));
        }
        const match = /^\/public\/areas\/([^/]+)\/(revision|pack)\.json$/.exec(pathname);
        if (match && (!api || hub)) {
            const area = decodeURIComponent(match[1]);
            const kind = match[2];
            const scenario = dashboardAreas.get(area);
            if (scenario || area === 'marmaris' || area === 'thessaly') {
                const feed = scenario ? await getFeed(scenario) : null;
                const merged = getMergedPack(area, feed);
                if (merged) {
                    const payload = kind === 'revision'
                        ? {revision: merged.revision, generated_at: merged.generated_at}
                        : merged;
                    res.writeHead(200, {...CITIZEN_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
                    return res.end(JSON.stringify(payload));
                }
            }
        }
        if (api) return proxyPublic(req, res, api, pathname + url.search);
        const rel = pathname.slice('/public/'.length);
        const filePath = safePath(PUBLIC_DIR, rel);
        if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
            res.writeHead(404, CITIZEN_HEADERS);
            return res.end('Not found');
        }
        return sendFile(res, filePath);
    }

    res.writeHead(404, CITIZEN_HEADERS);
    res.end('Not found');
});

server.listen(port, host, () => {
    console.log(`\nNature Shield Citizen Mobile App running:`);
    console.log(`  Local:        http://127.0.0.1:${port}/app/`);
    console.log(`  Mobile View:  http://127.0.0.1:${port}/app/?view=mobile`);
    for (const ip of lanAddresses()) {
        console.log(`  Phone (LAN):  http://${ip}:${port}/app/`);
    }
    console.log(`  Data source:  ${api ? `Live proxy -> ${api}` : 'Bundled offline snapshot (public/)'}`);
    if (hub) {
        const areas = [...dashboardAreas.entries()].map(([a, s]) => `${a}:${s}`).join(', ');
        console.log(`  Dashboard hub: ${hub} (areas: ${areas})`);
    }
    console.log('');
});
