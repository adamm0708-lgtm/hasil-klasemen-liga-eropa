'use strict';
/* Hasil & Klasemen Liga Eropa — data LIVE dari API publik (ESPN + TheSportsDB).
   Tanpa API key, tanpa proxy CORS, tanpa data snapshot.
   - Hasil & jadwal: ESPN scoreboard per tanggal (UTC).
   - Detail laga (gol, kartu, pergantian, statistik): ESPN summary -> keyEvents + boxscore.
   - Klasemen: ESPN summary -> standings.groups[0].standings.entries (tabel penuh);
     cadangan: TheSportsDB lookuptable (kunci uji "123", hanya mengembalikan 5 baris).
   - Ticker transfer: ESPN news, difilter kata kunci transfer. */

var LEAGUES = [
  { id: 'epl',        name: 'Liga Inggris',      espn: 'eng.1',           tsdb: 4328, size: 20,
    zones: { ucl: [1, 4], uel: [5, 5], uecl: [6, 6], deg: [18, 20] },
    zoneLabels: { ucl: 'Zona Liga Champions', uel: 'Zona Liga Europa', uecl: 'Zona Conference League', deg: 'Zona degradasi' } },
  { id: 'laliga',     name: 'La Liga',           espn: 'esp.1',           tsdb: 4335, size: 20,
    zones: { ucl: [1, 4], uel: [5, 5], uecl: [6, 6], deg: [18, 20] },
    zoneLabels: { ucl: 'Zona Liga Champions', uel: 'Zona Liga Europa', uecl: 'Zona Conference League', deg: 'Zona degradasi' } },
  { id: 'seriea',     name: 'Serie A',           espn: 'ita.1',           tsdb: 4332, size: 20,
    zones: { ucl: [1, 4], uel: [5, 5], uecl: [6, 6], deg: [18, 20] },
    zoneLabels: { ucl: 'Zona Liga Champions', uel: 'Zona Liga Europa', uecl: 'Zona Conference League', deg: 'Zona degradasi' } },
  { id: 'bundesliga', name: 'Bundesliga',        espn: 'ger.1',           tsdb: 4331, size: 18,
    zones: { ucl: [1, 4], uel: [5, 5], uecl: [6, 6], deg: [17, 18] },
    zoneLabels: { ucl: 'Zona Liga Champions', uel: 'Zona Liga Europa', uecl: 'Zona Conference League', deg: 'Zona degradasi' } },
  { id: 'ligue1',     name: 'Ligue 1',           espn: 'fra.1',           tsdb: 4334, size: 18,
    zones: { ucl: [1, 4], uel: [5, 5], uecl: [6, 6], deg: [17, 18] },
    zoneLabels: { ucl: 'Zona Liga Champions', uel: 'Zona Liga Europa', uecl: 'Zona Conference League', deg: 'Zona degradasi' } },
  { id: 'ucl',        name: 'Champions League',  espn: 'uefa.champions',  tsdb: 4480, size: 36,
    zones: { ucl: [1, 8], uel: [9, 24], deg: [25, 36] },
    zoneLabels: { ucl: 'Lolos langsung 16 besar', uel: 'Play-off', deg: 'Tersingkir' } },
  { id: 'uel',        name: 'Europa League',     espn: 'uefa.europa',     tsdb: 4481, size: 36,
    zones: { ucl: [1, 8], uel: [9, 24], deg: [25, 36] },
    zoneLabels: { ucl: 'Lolos langsung 16 besar', uel: 'Play-off', deg: 'Tersingkir' } },
  { id: 'uecl',       name: 'Conference League', espn: 'uefa.europa.conf', tsdb: 5071, size: 36,
    zones: { ucl: [1, 8], uel: [9, 24], deg: [25, 36] },
    zoneLabels: { ucl: 'Lolos langsung 16 besar', uel: 'Play-off', deg: 'Tersingkir' } },
  { id: 'ligaindo',    name: 'Liga Indonesia',    espn: 'idn.1',           tsdb: 4790, size: 18,
    tsdbFallback: true,
    zones: { ucl: [1, 2], deg: [16, 18] },
    zoneLabels: { ucl: 'Zona kompetisi Asia (AFC)', deg: 'Zona degradasi' } }
];

var NEWS_SLUGS = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions'];
var TRANSFER_RE = /transfer|rumor|rumour|\bbid\b|sign|deal|target|join|exit/i;
var CACHE_TTL = 15 * 60 * 1000;      // 15 menit untuk liga+tampilan & ticker
var CACHE_VERSION = 4;               // naikkan tiap ada perubahan bentuk/sumber data — cache lama otomatis diabaikan
var SUMMARY_TTL = 60 * 60 * 1000;    // 60 menit untuk detail laga (tidak berubah setelah FT)
var LIVE_TTL = 30 * 1000;            // 30 detik untuk data live (skor + menit berjalan)
var LIVE_POLL_MS = 30 * 1000;        // refresh otomatis tiap 30 detik saat tab Live / Klasemen dibuka

var state = { league: LEAGUES[0], view: 'results', liveTimer: null, lastTable: null, lastTableLeague: null };
var currentEvents = new Map();       // eventId -> event (untuk modal)
var lastUpdatedTs = null;

/* ---------------- util ---------------- */
function $(sel) { return document.querySelector(sel); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

var dtfDate = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
var dtfTime = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });
var dtfClock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });

function fmtDate(iso) { try { return dtfDate.format(new Date(iso)); } catch (e) { return iso; } }
function fmtTime(iso) { try { return dtfTime.format(new Date(iso)) + ' WIB'; } catch (e) { return ''; } }
function fmtUpdated(ts) { try { return dtfClock.format(new Date(ts)) + ' WIB'; } catch (e) { return ''; } }

/* tanggal YYYYMMDD (UTC) untuk parameter dates= ESPN */
function ymdUTC(offsetDays) {
  var d = new Date(Date.now() + offsetDays * 86400000);
  var y = d.getUTCFullYear();
  var m = String(d.getUTCMonth() + 1).padStart(2, '0');
  var day = String(d.getUTCDate()).padStart(2, '0');
  return y + m + day;
}

function ytSearchUrl(home, away) {
  return 'https://www.youtube.com/results?search_query=' +
    encodeURIComponent(home + ' vs ' + away + ' highlights');
}

/* ---------------- cache localStorage ---------------- */
function getCache(key, ttl) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    var obj = JSON.parse(raw);
    if (!obj || !obj.ts || obj.v !== CACHE_VERSION || (Date.now() - obj.ts > ttl)) return null;
    return obj;
  } catch (e) { return null; }
}
function setCache(key, data) {
  try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), v: CACHE_VERSION, data: data })); } catch (e) {}
}
function clearCache(key) { try { localStorage.removeItem(key); } catch (e) {} }

/* ---------------- API ---------------- */
function fetchJSON(url, timeoutMs) {
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000);
  return fetch(url, { signal: ctrl.signal }).then(function (res) {
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }).then(function (txt) {
    /* TheSportsDB kunci uji kadang membalas HTTP 200 dengan badan kosong —
       res.json() atas badan kosong melempar TypeError mentah ke layar. */
    if (!txt || !txt.trim()) throw new Error('Respon kosong dari server.');
    try { return JSON.parse(txt); } catch (e) { throw new Error('Respon server tidak valid.'); }
  }).catch(function (err) {
    clearTimeout(timer);
    throw err;
  });
}
function espnScoreboard(slug, ymd) {
  return fetchJSON('https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/scoreboard?dates=' + ymd);
}
function espnSummary(slug, eventId) {
  return fetchJSON('https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/summary?event=' + eventId);
}
function espnNews(slug, limit) {
  return fetchJSON('https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/news?limit=' + (limit || 10));
}
function tsdbTable(id) {
  return fetchJSON('https://www.thesportsdb.com/api/v1/json/123/lookuptable.php?l=' + id + '&s=2026-2027');
}
function tsdbSeasonEvents(id) {
  return fetchJSON('https://www.thesportsdb.com/api/v1/json/123/eventsseason.php?id=' + id + '&s=2026-2027');
}
function tsdbNextLeague(id) {
  return fetchJSON('https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=' + id);
}
function tsdbLastLeague(id) {
  return fetchJSON('https://www.thesportsdb.com/api/v1/json/123/eventslastleague.php?id=' + id);
}
function tsdbPastLeague(id) {
  return fetchJSON('https://www.thesportsdb.com/api/v1/json/123/eventspastleague.php?id=' + id);
}

/* TheSportsDB -> bentuk event ESPN, supaya render Hasil/Jadwal yang sama bisa dipakai.
   strTime TSDB dalam UTC (08:30 UTC = 15:30 WIB, sesuai jam kick-off Liga 1).
   id diberi awalan 'tsdb-' agar tidak tertukar dengan id event ESPN (mis. di findAnchorEvents). */
function tsdbEventToEspn(e, fromPast) {
  var st = e.strStatus || '';
  var state = 'pre';
  if (st === 'FT' || /finished/i.test(st)) state = 'post';
  else if (/^(1H|HT|2H|ET|PEN)$/i.test(st) || /half|extra time|penalt/i.test(st)) state = 'in';
  /* TSDB telat mengubah status laga yang sudah selesai (masih '2H' 30 menit setelah
     peluit akhir — terbukti Persebaya vs Persib 6 Des 2026). eventspastleague hanya
     berisi laga yang sudah dimainkan, jadi laga 'in' dari sana yang kick-off-nya
     sudah >120 menit lalu dianggap selesai. Ambang 120 menit, BUKAN 95: kick-off
     bisa molor dan babak pertama bisa panjang — laga ini masih menit 82' padahal
     sudah 103 menit sejak jadwal kick-off, jadi 95 menit terbukti terlalu pendek
     dan sempat salah menandai laga yang masih jalan sebagai selesai. */
  if (fromPast && state === 'in') {
    var kickoff = new Date((e.dateEvent || '') + 'T' + (e.strTime || '00:00:00') + 'Z').getTime();
    if (!isNaN(kickoff) && Date.now() - kickoff > 120 * 60000) state = 'post';
  }
  function score(v) { return v == null ? null : Number(v); }
  return {
    id: 'tsdb-' + e.idEvent,
    date: (e.dateEvent || '') + 'T' + (e.strTime || '00:00:00') + 'Z',
    status: { type: { state: state, detail: state === 'post' ? 'FT' : '' } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { displayName: e.strHomeTeam || '', shortDisplayName: e.strHomeTeam || '', logo: e.strHomeTeamBadge || '' }, score: score(e.intHomeScore) },
      { homeAway: 'away', team: { displayName: e.strAwayTeam || '', shortDisplayName: e.strAwayTeam || '', logo: e.strAwayTeamBadge || '' }, score: score(e.intAwayScore) }
    ] }]
  };
}

/* Cadangan TSDB untuk liga yang ESPN-nya kosong (saat ini hanya Liga Indonesia).
   eventsseason = musim penuh, eventsnextleague = laga berikut, eventslastleague = laga lalu,
   eventspastleague = laga yang sudah dimainkan (PENTING: eventslastleague sering
   kosong untuk liga ini — Persebaya vs Persib 6 Des 2026 hanya ada di eventspastleague).
   Data kunci uji TSDB sangat parsial (eventsseason hanya 15 laga awal musim Sep 2026) —
   jadi keempat sumber digabung, lalu difilter ke jendela tanggal yang sama dengan ESPN. */
function loadTsdbFallbackEvents(league) {
  var key = 'ler_' + league.id + '_tsdb';
  var cached = getCache(key, CACHE_TTL);
  if (cached) return Promise.resolve(cached.data);
  return Promise.allSettled([tsdbSeasonEvents(league.tsdb), tsdbNextLeague(league.tsdb), tsdbLastLeague(league.tsdb), tsdbPastLeague(league.tsdb)])
    .then(function (settled) {
      var map = new Map();
      settled.forEach(function (s, i) {
        if (s.status !== 'fulfilled') return;
        (s.value.events || []).forEach(function (e) {
          if (e && e.idEvent) map.set(String(e.idEvent), tsdbEventToEspn(e, i === 3));
        });
      });
      var events = Array.from(map.values()).sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
      setCache(key, events);
      return events;
    });
}

/* filter cadangan TSDB ke jendela yang sama dengan ESPN: hasil = 7 hari terakhir,
   jadwal = 7 hari ke depan (toleransi +1 hari untuk pergantian tanggal UTC). */
function tsdbWindowEvents(league, mode) {
  var now = Date.now();
  var from = mode === 'results' ? now - 7 * 86400000 : now;
  var to = mode === 'results' ? now : now + 8 * 86400000;
  var want = mode === 'results' ? 'post' : 'pre';
  return loadTsdbFallbackEvents(league).then(function (events) {
    return events.filter(function (ev) {
      var st = ev.status && ev.status.type && ev.status.type.state;
      var t = new Date(ev.date).getTime();
      return st === want && t >= from && t <= to;
    });
  });
}

/* ---------------- pemuat data ---------------- */
function loadResults(league) {
  var key = 'ler_' + league.id + '_results';
  var cached = getCache(key, CACHE_TTL);
  if (cached) return Promise.resolve({ data: cached.data, ts: cached.ts, cached: true });
  var days = [0, -1, -2, -3, -4, -5, -6];
  return Promise.allSettled(days.map(function (o) { return espnScoreboard(league.espn, ymdUTC(o)); }))
    .then(function (settled) {
      var map = new Map();
      var anyOk = false;
      settled.forEach(function (s) {
        if (s.status !== 'fulfilled') return;
        anyOk = true;
        (s.value.events || []).forEach(function (ev) {
          var st = ev.status && ev.status.type && ev.status.type.state;
          if (st === 'post') map.set(ev.id, ev);
        });
      });
      if (!anyOk && !league.tsdbFallback) throw new Error('Gagal memuat hasil — periksa koneksi internet, lalu coba lagi.');
      var events = Array.from(map.values()).sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
      if (!events.length && league.tsdbFallback) {
        /* ESPN kosong untuk liga ini — coba cadangan TSDB (atau kalau ESPN gagal total) */
        return tsdbWindowEvents(league, 'results').then(function (fb) {
          if (fb.length) return fb;
          if (!anyOk) throw new Error('Gagal memuat hasil — periksa koneksi internet, lalu coba lagi.');
          return [];
        });
      }
      return events;
    })
    .then(function (events) {
      setCache(key, events);
      return { data: events, ts: Date.now(), cached: false };
    });
}

function loadFixtures(league) {
  var key = 'ler_' + league.id + '_fixtures';
  var cached = getCache(key, CACHE_TTL);
  if (cached) return Promise.resolve({ data: cached.data, ts: cached.ts, cached: true });
  var days = [0, 1, 2, 3, 4, 5, 6, 7];
  return Promise.allSettled(days.map(function (o) { return espnScoreboard(league.espn, ymdUTC(o)); }))
    .then(function (settled) {
      var map = new Map();
      var anyOk = false;
      settled.forEach(function (s) {
        if (s.status !== 'fulfilled') return;
        anyOk = true;
        (s.value.events || []).forEach(function (ev) {
          var st = ev.status && ev.status.type && ev.status.type.state;
          if (st === 'pre') map.set(ev.id, ev);
        });
      });
      if (!anyOk && !league.tsdbFallback) throw new Error('Gagal memuat jadwal — periksa koneksi internet, lalu coba lagi.');
      var events = Array.from(map.values()).sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
      if (!events.length && league.tsdbFallback) {
        /* ESPN kosong untuk liga ini — coba cadangan TSDB (atau kalau ESPN gagal total) */
        return tsdbWindowEvents(league, 'fixtures').then(function (fb) {
          if (fb.length) return fb;
          if (!anyOk) throw new Error('Gagal memuat jadwal — periksa koneksi internet, lalu coba lagi.');
          return [];
        });
      }
      return events;
    })
    .then(function (events) {
      setCache(key, events);
      return { data: events, ts: Date.now(), cached: false };
    });
}

/* ---------------- data LIVE ----------------
   Skor + menit berjalan dari ESPN scoreboard. Satu laga bisa menyeberang
   tanggal UTC (mis. kick-off 00:30 WIB = 17:30 UTC sehari sebelumnya),
   jadi selalu ambil hari ini + kemarin (UTC). State 'in' = sedang jalan. */
function isLiveEvent(ev) {
  var st = ev.status && ev.status.type && ev.status.type.state;
  return st === 'in';
}

function liveEventsFromSettled(settled) {
  var map = new Map();
  settled.forEach(function (s) {
    if (s.status !== 'fulfilled') return;
    (s.value.events || []).forEach(function (ev) {
      if (isLiveEvent(ev)) map.set(ev.id, ev);
    });
  });
  return Array.from(map.values());
}

/* semua laga live dari 8 liga (untuk tab Live + badge jumlah) */
function loadLiveAll(force) {
  var key = 'ler_live_all';
  if (!force) {
    var cached = getCache(key, LIVE_TTL);
    if (cached) return Promise.resolve({ data: cached.data, ts: cached.ts, cached: true });
  }
  var jobs = [];
  LEAGUES.forEach(function (l) {
    jobs.push(espnScoreboard(l.espn, ymdUTC(0)).then(function (d) { return { league: l, data: d }; }));
    jobs.push(espnScoreboard(l.espn, ymdUTC(-1)).then(function (d) { return { league: l, data: d }; }));
  });
  return Promise.allSettled(jobs).then(function (settled) {
    var matches = [];
    var anyOk = false;
    settled.forEach(function (s) {
      if (s.status !== 'fulfilled') return;
      anyOk = true;
      liveEventsFromSettled([{ status: 'fulfilled', value: s.value.data }]).forEach(function (ev) {
        matches.push({ league: s.value.league, event: ev });
      });
    });
    if (!anyOk) throw new Error('Gagal memuat laga live — periksa koneksi internet, lalu coba lagi.');
    /* Liga cadangan (ESPN kosong, mis. Liga Indonesia): laga live dari TSDB.
       Skor ikut cache cadangan 15 menit — tidak secepat ESPN (30 detik), tapi
       lebih baik daripada tidak muncul sama sekali. */
    var fbJobs = LEAGUES.filter(function (l) { return l.tsdbFallback; }).map(function (l) {
      return loadTsdbFallbackEvents(l).then(function (events) {
        events.forEach(function (ev) { if (isLiveEvent(ev)) matches.push({ league: l, event: ev }); });
      }).catch(function () {});
    });
    return Promise.all(fbJobs).then(function () {
      matches.sort(function (a, b) { return new Date(a.event.date) - new Date(b.event.date); });
      setCache(key, matches);
      return { data: matches, ts: Date.now(), cached: false };
    });
  });
}

/* laga live satu liga (untuk overlay klasemen live) */
function loadLiveLeague(league, force) {
  var key = 'ler_' + league.id + '_live';
  if (!force) {
    var cached = getCache(key, LIVE_TTL);
    if (cached) return Promise.resolve({ data: cached.data, ts: cached.ts, cached: true });
  }
  return Promise.allSettled([espnScoreboard(league.espn, ymdUTC(0)), espnScoreboard(league.espn, ymdUTC(-1))])
    .then(function (settled) {
      var anyOk = false;
      settled.forEach(function (s) { if (s.status === 'fulfilled') anyOk = true; });
      if (!anyOk) throw new Error('live-unavailable');
      var events = liveEventsFromSettled(settled);
      events.sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
      setCache(key, events);
      return { data: events, ts: Date.now(), cached: false };
    });
}

function updateLiveBadge(count) {
  var el = $('#liveCount');
  if (!el) return;
  if (count > 0) {
    el.hidden = false;
    el.textContent = count;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

/* cari beberapa event terbaru sebagai kandidat jangkar klasemen.
   TIDAK semua summary ESPN berisi blok standings — mis. 10 Des 2026,
   summary laga terbaru Europa League (Sunderland–Milan) dan 3 laga
   terbaru Conference League kosong standings-nya, sementara laga lain
   di hari yang sama lengkap 36 tim. Karena itu kembalikan daftar
   kandidat (terbaru dulu, maks 6); loadTable mencoba satu per satu
   sampai ada yang berisi standings. Satu jangkar saja = klasemen
   hilang tiap kali laga terbarunya kebetulan tanpa standings. */
function findAnchorEvents(league) {
  function pickIds(evs) {
    var ids = [], seen = {};
    evs.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    for (var i = 0; i < evs.length && ids.length < 6; i++) {
      var cid = String(evs[i].id || '');
      /* lewati event cadangan TSDB (id 'tsdb-...') — bukan event ESPN, summary-nya tidak ada */
      if (!cid || cid.indexOf('tsdb-') === 0 || seen[cid]) continue;
      seen[cid] = true;
      ids.push(cid);
    }
    return ids;
  }
  var cachedRes = getCache('ler_' + league.id + '_results', CACHE_TTL);
  if (cachedRes && cachedRes.data && cachedRes.data.length) {
    var ids = pickIds(cachedRes.data.slice());
    if (ids.length) return Promise.resolve(ids);
  }
  var batches = [[0, -1, -2, -3, -4, -5, -6], [-7, -8, -9, -10, -11, -12, -13]];
  var chain = Promise.resolve([]);
  batches.forEach(function (batch) {
    chain = chain.then(function (found) {
      if (found.length) return found;
      return Promise.allSettled(batch.map(function (o) { return espnScoreboard(league.espn, ymdUTC(o)); }))
        .then(function (settled) {
          var evs = [];
          settled.forEach(function (s) {
            if (s.status === 'fulfilled') evs.push.apply(evs, (s.value.events || []));
          });
          return pickIds(evs);
        });
    });
  });
  return chain;
}

function logoOf(entry) {
  var l = entry && entry.logo;
  if (Array.isArray(l)) return (l[0] && (l[0].href || l[0])) || '';
  if (l && typeof l === 'object') return l.href || '';
  return l || '';
}

function loadTable(league) {
  var key = 'ler_' + league.id + '_table';
  var cached = getCache(key, CACHE_TTL);
  if (cached) return Promise.resolve({ data: cached.data, ts: cached.ts, cached: true });

  /* 1) Utama: klasemen penuh dari ESPN summary — coba jangkar satu per
     satu sampai ada summary yang berisi standings (lihat findAnchorEvents). */
  return findAnchorEvents(league).then(function (anchorIds) {
    if (!anchorIds.length) throw new Error('no-anchor');
    var chain = Promise.reject();
    anchorIds.forEach(function (id) {
      chain = chain.catch(function () {
        return espnSummary(league.espn, id).then(function (sum) {
          var entries = (((sum || {}).standings || {}).groups || [])[0];
          entries = (entries && entries.standings && entries.standings.entries) || [];
          if (!entries.length) throw new Error('no-entries');
          return entries;
        });
      });
    });
    return chain;
  }).then(function (entries) {
    var rows = entries.map(function (e) {
      var stat = {};
      (e.stats || []).forEach(function (s) { stat[s.name] = s; });
      return {
        rank: num(stat.rank && stat.rank.value),
        team: e.team || '',
        logo: logoOf(e),
        played: num(stat.gamesPlayed && stat.gamesPlayed.value),
        won: num(stat.wins && stat.wins.value),
        drawn: num(stat.ties && stat.ties.value),
        lost: num(stat.losses && stat.losses.value),
        gd: num(stat.pointDifferential && stat.pointDifferential.value),
        points: num(stat.points && stat.points.value)
      };
    });
    var data = { rows: rows, source: 'ESPN', partial: false };
    setCache(key, data);
    return { data: data, ts: Date.now(), cached: false };
  }).catch(function () {
    /* 2) Cadangan: TheSportsDB (kunci uji hanya mengembalikan 5 baris — jujur dilabeli) */
    return tsdbTable(league.tsdb).then(function (d) {
      var rows = (d.table || []).map(function (r) {
        return {
          rank: num(r.intRank), team: r.strTeam || '', logo: r.strBadge || '',
          played: num(r.intPlayed), won: num(r.intWin), drawn: num(r.intDraw),
          lost: num(r.intLoss), gd: num(r.intGoalDifference), points: num(r.intPoints),
          gf: num(r.intGoalsFor), ga: num(r.intGoalsAgainst)
        };
      });
      if (!rows.length) throw new Error('Klasemen gagal dimuat dari semua sumber.');
      var data = { rows: rows, source: 'TheSportsDB', partial: rows.length < league.size };
      setCache(key, data);
      return { data: data, ts: Date.now(), cached: false };
    });
  });
}

/* ---------------- ticker transfer ---------------- */
function loadTicker() {
  var cached = getCache('ler_ticker', CACHE_TTL);
  if (cached) { renderTicker(cached.data); return; }
  Promise.allSettled(NEWS_SLUGS.map(function (s) { return espnNews(s, 10); }))
    .then(function (settled) {
      var seen = {};
      var items = [];
      settled.forEach(function (st) {
        if (st.status !== 'fulfilled') return;
        (st.value.articles || []).forEach(function (a) {
          var h = a.headline || '';
          if (!TRANSFER_RE.test(h)) return;
          var k = h.toLowerCase();
          if (seen[k]) return;
          seen[k] = true;
          var url = (a.links && a.links.web && a.links.web.href) || '';
          items.push({ headline: h, url: url });
        });
      });
      if (items.length) setCache('ler_ticker', items);
      renderTicker(items);
    })
    .catch(function () { renderTicker([]); });
}

function renderTicker(items) {
  var track = $('#tickerTrack');
  if (!items || !items.length) {
    track.innerHTML = '<span class="ticker-item">Belum ada kabar transfer terbaru hari ini.</span>';
    return;
  }
  var html = items.map(function (it) {
    var inner = esc(it.headline);
    if (it.url) return '<a class="ticker-item" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + inner + '</a><span class="ticker-sep">&#9679;</span>';
    return '<span class="ticker-item">' + inner + '</span><span class="ticker-sep">&#9679;</span>';
  }).join('');
  track.innerHTML = html + html; /* ganda untuk loop mulus */
}

/* ---------------- render ---------------- */
function compOf(ev, side) {
  var comps = ((ev.competitions || [])[0] || {}).competitors || [];
  for (var i = 0; i < comps.length; i++) {
    if (comps[i].homeAway === side) return comps[i];
  }
  return comps[side === 'home' ? 0 : 1] || {};
}
function teamName(c) {
  var t = c.team || {};
  return t.shortDisplayName || t.displayName || t.name || '';
}
function teamLogo(c) { return (c.team && c.team.logo) || ''; }
function teamScore(c) { return (c.score == null ? '' : String(c.score)); }

function showLoading(msg) {
  $('#content').innerHTML = '<div class="loading"><div class="spinner"></div>' + esc(msg || 'Memuat data live…') + '</div>';
  $('#legend').textContent = '';
}
function showError(msg) {
  $('#content').innerHTML = '<div class="error-box"><p>' + esc(msg) + '</p>' +
    '<button type="button" data-action="retry">Coba lagi</button></div>';
  $('#legend').textContent = '';
}
function setUpdated(ts) {
  lastUpdatedTs = ts;
  $('#updatedAt').textContent = ts ? ('Terakhir diperbarui ' + fmtUpdated(ts)) : 'Belum diperbarui';
}

function groupByWibDate(events) {
  var groups = {};
  var order = [];
  events.forEach(function (ev) {
    var key = fmtDate(ev.date);
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push(ev);
  });
  return order.map(function (k) { return { date: k, events: groups[k] }; });
}

function matchRowHtml(ev, opts) {
  var home = compOf(ev, 'home');
  var away = compOf(ev, 'away');
  var hn = teamName(home), an = teamName(away);
  var clickable = opts && opts.clickable;
  var timeHtml;
  if (opts && opts.mode === 'fixtures') {
    timeHtml = '<span>' + esc(fmtTime(ev.date)) + '</span>';
  } else {
    var detail = (ev.status && ev.status.type && ev.status.type.detail) || 'FT';
    timeHtml = '<span class="ft">' + esc(detail) + '</span><br><span>' + esc(fmtTime(ev.date)) + '</span>';
  }
  var scoreHtml = (opts && opts.mode === 'fixtures')
    ? '<span class="dash">vs</span>'
    : '<span>' + esc(teamScore(home)) + '</span> - <span>' + esc(teamScore(away)) + '</span>';
  var cls = 'match' + (clickable ? ' clickable' : '');
  return '<article class="' + cls + '" ' + (clickable ? 'data-event-id="' + esc(ev.id) + '" tabindex="0" role="button" aria-label="Lihat detail ' + esc(hn + ' vs ' + an) + '"' : '') + '>' +
    '<div class="match-time">' + timeHtml + '</div>' +
    '<div class="team home"><span>' + esc(hn) + '</span>' + (teamLogo(home) ? '<img src="' + esc(teamLogo(home)) + '" alt="" loading="lazy">' : '') + '</div>' +
    '<div class="score">' + scoreHtml + '</div>' +
    '<div class="team away">' + (teamLogo(away) ? '<img src="' + esc(teamLogo(away)) + '" alt="" loading="lazy">' : '') + '<span>' + esc(an) + '</span></div>' +
    '<div class="chev">' + (clickable ? '&#8250;' : '') + '</div>' +
    (clickable
      ? '<a class="yt-link" href="' + esc(ytSearchUrl(hn, an)) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()">&#9654; Tonton cuplikan di YouTube</a>'
      : '') +
    '</article>';
}

function renderResults(events) {
  currentEvents = new Map();
  events.forEach(function (ev) { currentEvents.set(String(ev.id), ev); });
  if (!events.length) {
    $('#content').innerHTML = '<div class="empty-box">Belum ada hasil dalam 7 hari terakhir untuk liga ini.</div>';
    $('#legend').textContent = '';
    return;
  }
  var html = groupByWibDate(events).map(function (g) {
    return '<div class="date-group"><h2>' + esc(g.date) + '</h2>' +
      g.events.map(function (ev) { return matchRowHtml(ev, { mode: 'results', clickable: true }); }).join('') + '</div>';
  }).join('');
  $('#content').innerHTML = html;
  $('#legend').textContent = 'Ketuk satu hasil untuk melihat pencetak gol, kartu, dan statistik. Tautan YouTube membuka pencarian cuplikan laga tersebut.';
}

/* ---------------- bagikan jadwal ke WhatsApp ----------------
   Teks berisi laga-laga di hari terdekat (biasanya hari ini) untuk liga
   yang sedang dipilih, klub + jam WIB. Dibuka lewat wa.me agar langsung
   masuk ke WhatsApp (aplikasi di HP, web di desktop). */
function waShareText(league, group) {
  var lines = ['*Jadwal ' + league.name + ' — ' + group.date + '*'];
  group.events.forEach(function (ev) {
    var hn = teamName(compOf(ev, 'home')), an = teamName(compOf(ev, 'away'));
    lines.push('• ' + hn + ' vs ' + an + ' — ' + fmtTime(ev.date));
  });
  lines.push('');
  lines.push('Hasil & klasemen: ' + location.origin + location.pathname);
  return lines.join('\n');
}
function openWaShare(text) {
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
}

/* Salin teks jadwal ke clipboard (tombol "Salin Jadwal") — pakai Clipboard
   API kalau ada, kalau tidak pakai textarea + execCommand sebagai cadangan. */
function copyText(text, btn) {
  var done = function () {
    var old = btn.textContent;
    btn.textContent = 'Disalin!';
    setTimeout(function () { btn.textContent = old; }, 2000);
  };
  var fallback = function () {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { /* biarkan tombol apa adanya */ }
    document.body.removeChild(ta);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, fallback);
  } else fallback();
}

function renderFixtures(league, events) {
  if (!events.length) {
    $('#content').innerHTML = '<div class="empty-box">Belum ada jadwal dalam 7 hari ke depan untuk liga ini.</div>';
    $('#legend').textContent = '';
    return;
  }
  var groups = groupByWibDate(events);
  var first = groups[0];
  var html = '<div class="share-bar">' +
    '<button type="button" class="share-wa-btn" id="shareWaBtn">Bagikan jadwal ke WhatsApp</button>' +
    '<button type="button" class="share-copy-btn" id="copyJadwalBtn">Salin Jadwal</button>' +
    '<span class="share-note">' + esc(first.events.length) + ' laga &middot; ' + esc(first.date) + '</span></div>';
  html += groups.map(function (g) {
    return '<div class="date-group"><h2>' + esc(g.date) + '</h2>' +
      g.events.map(function (ev) { return matchRowHtml(ev, { mode: 'fixtures', clickable: false }); }).join('') + '</div>';
  }).join('');
  $('#content').innerHTML = html;
  $('#legend').textContent = 'Semua jam sudah dalam WIB.';
  var btn = $('#shareWaBtn');
  if (btn) btn.addEventListener('click', function () { openWaShare(waShareText(league, first)); });
  var copyBtn = $('#copyJadwalBtn');
  if (copyBtn) copyBtn.addEventListener('click', function () { copyText(waShareText(league, first), copyBtn); });
}

/* ---------------- tab Live ---------------- */
var HALF_ID = {
  'Halftime': 'Jeda', 'End of 1st Half': 'Jeda',
  '1st Half': 'Babak 1', '2nd Half': 'Babak 2',
  '1st Extra Time': 'ET Babak 1', '2nd Extra Time': 'ET Babak 2',
  'Penalties': 'Adu Penalti', 'Full Time': 'FT'
};

function liveMatchRowHtml(ev) {
  var home = compOf(ev, 'home');
  var away = compOf(ev, 'away');
  var hn = teamName(home), an = teamName(away);
  var clock = (ev.status && ev.status.displayClock) || '';
  var detail = (ev.status && ev.status.type && ev.status.type.detail) || '';
  var detailId = HALF_ID[detail] || detail;
  var timeHtml = '<span class="live-clock"><span class="live-dot"></span>' + esc(clock) + '</span><br><span>' + esc(detailId) + '</span>';
  return '<article class="match live clickable" data-event-id="' + esc(ev.id) + '" tabindex="0" role="button" aria-label="Lihat detail ' + esc(hn + ' vs ' + an) + '">' +
    '<div class="match-time">' + timeHtml + '</div>' +
    '<div class="team home"><span>' + esc(hn) + '</span>' + (teamLogo(home) ? '<img src="' + esc(teamLogo(home)) + '" alt="" loading="lazy">' : '') + '</div>' +
    '<div class="score live-score"><span>' + esc(teamScore(home)) + '</span> - <span>' + esc(teamScore(away)) + '</span></div>' +
    '<div class="team away">' + (teamLogo(away) ? '<img src="' + esc(teamLogo(away)) + '" alt="" loading="lazy">' : '') + '<span>' + esc(an) + '</span></div>' +
    '<div class="chev">&#8250;</div>' +
    '<a class="yt-link" href="' + esc(ytSearchUrl(hn, an)) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()">&#9654; Tonton cuplikan di YouTube</a>' +
    '</article>';
}

function renderLive(matches) {
  currentEvents = new Map();
  matches.forEach(function (m) { currentEvents.set(String(m.event.id), m.event); });
  if (!matches.length) {
    $('#content').innerHTML = '<div class="empty-box">Tidak ada laga yang sedang berjalan saat ini.<br>Tab ini refresh otomatis tiap 30 detik — laga yang baru kick-off akan muncul sendiri.</div>';
    $('#legend').textContent = 'Semua jam sudah dalam WIB.';
    updateLiveBadge(0);
    return;
  }
  updateLiveBadge(matches.length);
  var byLeague = {};
  var order = [];
  matches.forEach(function (m) {
    var k = m.league.id;
    if (!byLeague[k]) { byLeague[k] = { league: m.league, items: [] }; order.push(k); }
    byLeague[k].items.push(m.event);
  });
  var html = order.map(function (k) {
    var g = byLeague[k];
    return '<div class="date-group"><h2>' + esc(g.league.name) + ' <span class="live-pill">LIVE</span></h2>' +
      g.items.map(function (ev) { return liveMatchRowHtml(ev); }).join('') + '</div>';
  }).join('');
  $('#content').innerHTML = html;
  $('#legend').textContent = 'Skor dan menit diperbarui otomatis tiap 30 detik. Ketuk satu laga untuk melihat pencetak gol dan statistik.';
}

/* ---------------- klasemen LIVE ----------------
   Klasemen resmi (ESPN) hanya berubah setelah laga selesai. Saat ada laga
   berjalan, hitung ulang dari skor menit itu juga: laga live dianggap
   selesai dengan skor saat ini (menang 3 poin, seri 1 poin), lalu urutkan
   ulang berdasarkan poin, selisih gol, dan posisi awal. */
function computeLiveTable(baseRows, liveEvents) {
  var rows = baseRows.map(function (r) {
    var c = {};
    Object.keys(r).forEach(function (k) { c[k] = r[k]; });
    c.baseRank = r.rank;
    c.live = false;
    return c;
  });
  var byName = {};
  rows.forEach(function (r) { byName[normName(r.team)] = r; });
  liveEvents.forEach(function (ev) {
    var home = compOf(ev, 'home');
    var away = compOf(ev, 'away');
    var hn = (home.team && home.team.displayName) || teamName(home);
    var an = (away.team && away.team.displayName) || teamName(away);
    var hr = byName[normName(hn)];
    var ar = byName[normName(an)];
    if (!hr || !ar) return;
    var hs = num(home.score), as = num(away.score);
    hr.live = true; ar.live = true;
    hr.played += 1; ar.played += 1;
    if (hs > as) { hr.won += 1; ar.lost += 1; hr.points += 3; }
    else if (hs < as) { ar.won += 1; hr.lost += 1; ar.points += 3; }
    else { hr.drawn += 1; ar.drawn += 1; hr.points += 1; ar.points += 1; }
    hr.gd += (hs - as); ar.gd += (as - hs);
    if (hr.gf != null) { hr.gf += hs; hr.ga += as; }
    if (ar.gf != null) { ar.gf += as; ar.ga += hs; }
  });
  rows.sort(function (a, b) {
    if (b.points !== a.points) return b.points - a.points;
    if (b.gd !== a.gd) return b.gd - a.gd;
    return a.baseRank - b.baseRank;
  });
  rows.forEach(function (r, i) {
    r.rank = i + 1;
    r.move = r.baseRank - r.rank; /* + = naik, - = turun */
  });
  return rows;
}

function renderTableLive(league, baseData, liveEvents) {
  var rows = computeLiveTable(baseData.rows || [], liveEvents);
  if (!rows.length) { renderTable(league, baseData); return; }
  var hasGF = rows.some(function (r) { return r.gf != null; });
  var html = '<div class="live-banner"><span class="live-dot"></span><strong>KLASEMEN LIVE</strong><span> — dihitung dari skor yang sedang berjalan, diperbarui tiap 30 detik</span></div>';
  html += '<div class="table-wrap"><table class="standings"><thead><tr>' +
    '<th>#</th><th></th><th style="text-align:left">Tim</th><th>M</th><th>Mng</th><th>S</th><th>K</th>' +
    (hasGF ? '<th>GM</th><th>GA</th>' : '') +
    '<th>SG</th><th>Poin</th></tr></thead><tbody>';
  rows.forEach(function (r) {
    var z = zoneOf(league, r.rank);
    var move = r.move > 0 ? '<span class="mv up" title="Naik ' + r.move + ' posisi">&#9650;' + r.move + '</span>'
      : (r.move < 0 ? '<span class="mv down" title="Turun ' + (-r.move) + ' posisi">&#9660;' + (-r.move) + '</span>'
      : '<span class="mv same" title="Posisi tetap">&ndash;</span>');
    html += '<tr' + (z ? ' class="z-' + z + '"' : '') + '>' +
      '<td>' + r.rank + '</td><td class="mv-cell">' + move + '</td>' +
      '<td class="team-cell">' + (r.logo ? '<img src="' + esc(r.logo) + '" alt="" loading="lazy">' : '') + esc(r.team) + (r.live ? ' <span class="live-pill sm">LIVE</span>' : '') + '</td>' +
      '<td>' + r.played + '</td><td>' + r.won + '</td><td>' + r.drawn + '</td><td>' + r.lost + '</td>' +
      (hasGF ? '<td>' + r.gf + '</td><td>' + r.ga + '</td>' : '') +
      '<td>' + (r.gd > 0 ? '+' + r.gd : r.gd) + '</td>' +
      '<td class="pts">' + r.points + '</td></tr>';
  });
  html += '</tbody></table></div>';
  if (baseData.partial) {
    html += '<p class="note">Menampilkan ' + rows.length + ' dari ' + league.size + ' tim — sumber cadangan (TheSportsDB) hanya menyediakan 5 baris teratas. Muat ulang untuk mencoba sumber utama (ESPN).</p>';
  }
  $('#content').innerHTML = html;
  var legendParts = [];
  Object.keys(league.zoneLabels).forEach(function (k) {
    legendParts.push('<span class="sw" style="background:' + zoneColor(k) + '"></span>' + esc(league.zoneLabels[k]));
  });
  $('#legend').innerHTML = legendParts.join('') + ' &nbsp;•&nbsp; Klasemen live diurutkan berdasarkan poin lalu selisih gol (bukan head-to-head) &nbsp;•&nbsp; Sumber: ' + esc(baseData.source || 'ESPN');
}

function applyLiveToTable(league, baseData, force) {
  loadLiveLeague(league, force).then(function (r) {
    if (state.league !== league || state.view !== 'table') return;
    if (!r.data.length) { renderTable(league, baseData); return; }
    renderTableLive(league, baseData, r.data);
  }).catch(function () {
    if (state.league !== league || state.view !== 'table') return;
    renderTable(league, baseData);
  });
}

/* refresh berkala saat tab Live / Klasemen dibuka */
function refreshLiveParts() {
  if (state.view === 'live') {
    loadLiveAll(true).then(function (r) {
      if (state.view !== 'live') return;
      setUpdated(r.ts);
      renderLive(r.data);
    }).catch(function () { /* biarkan tampilan lama; coba lagi di polling berikut */ });
  } else if (state.view === 'table' && state.lastTable && state.lastTableLeague) {
    applyLiveToTable(state.lastTableLeague, state.lastTable, true);
  }
}
function startLiveTimer() {
  stopLiveTimer();
  if (state.view === 'live' || state.view === 'table') {
    state.liveTimer = setInterval(refreshLiveParts, LIVE_POLL_MS);
  }
}
function stopLiveTimer() {
  if (state.liveTimer) { clearInterval(state.liveTimer); state.liveTimer = null; }
}

function zoneOf(league, rank) {
  var z = league.zones;
  if (z.ucl && rank >= z.ucl[0] && rank <= z.ucl[1]) return 'ucl';
  if (z.uel && rank >= z.uel[0] && rank <= z.uel[1]) return 'uel';
  if (z.uecl && rank >= z.uecl[0] && rank <= z.uecl[1]) return 'uecl';
  if (z.deg && rank >= z.deg[0] && rank <= z.deg[1]) return 'deg';
  return '';
}
function zoneColor(cls) {
  return { ucl: '#1f9d55', uel: '#e07b00', uecl: '#2563eb', deg: '#c0392b' }[cls] || '#999';
}

function renderTable(league, data) {
  var rows = data.rows || [];
  if (!rows.length) {
    $('#content').innerHTML = '<div class="empty-box">Klasemen belum tersedia untuk liga ini.</div>';
    $('#legend').textContent = '';
    return;
  }
  var hasGF = rows.some(function (r) { return r.gf != null; });
  var html = '<div class="table-wrap"><table class="standings"><thead><tr>' +
    '<th>#</th><th style="text-align:left">Tim</th><th>M</th><th>Mng</th><th>S</th><th>K</th>' +
    (hasGF ? '<th>GM</th><th>GA</th>' : '') +
    '<th>SG</th><th>Poin</th></tr></thead><tbody>';
  rows.forEach(function (r) {
    var z = zoneOf(league, r.rank);
    html += '<tr' + (z ? ' class="z-' + z + '"' : '') + '>' +
      '<td>' + r.rank + '</td>' +
      '<td class="team-cell">' + (r.logo ? '<img src="' + esc(r.logo) + '" alt="" loading="lazy">' : '') + esc(r.team) + '</td>' +
      '<td>' + r.played + '</td><td>' + r.won + '</td><td>' + r.drawn + '</td><td>' + r.lost + '</td>' +
      (hasGF ? '<td>' + r.gf + '</td><td>' + r.ga + '</td>' : '') +
      '<td>' + (r.gd > 0 ? '+' + r.gd : r.gd) + '</td>' +
      '<td class="pts">' + r.points + '</td></tr>';
  });
  html += '</tbody></table></div>';
  if (data.partial) {
    html += '<p class="note">Menampilkan ' + rows.length + ' dari ' + league.size + ' tim — sumber cadangan (TheSportsDB) hanya menyediakan 5 baris teratas. Muat ulang untuk mencoba sumber utama (ESPN).</p>';
  }
  $('#content').innerHTML = html;
  var legendParts = [];
  Object.keys(league.zoneLabels).forEach(function (k) {
    legendParts.push('<span class="sw" style="background:' + zoneColor(k) + '"></span>' + esc(league.zoneLabels[k]));
  });
  $('#legend').innerHTML = legendParts.join('') + ' &nbsp;•&nbsp; Sumber: ' + esc(data.source || 'ESPN');
}

/* ---------------- detail laga (modal) ---------------- */
function normTeam(s) { return normName(s); }

function parseKeyEvents(keyEvents, homeName, awayName) {
  var goals = [], cards = [], subs = [];
  (keyEvents || []).forEach(function (ev) {
    var type = (ev.type && ev.type.text) || '';
    var clock = (ev.clock && ev.clock.displayValue) || '';
    var text = ev.text || '';
    if (type === 'Goal' || type === 'Penalty - Scored') {
      var m = text.match(/\. ([^(]+) \(([^)]+)\)/);
      var scorer = m ? m[1].trim() : '';
      var team = m ? m[2].trim() : '';
      var assistM = text.match(/Assisted by ([^.]+)\./);
      var isPen = /penalt/i.test(text) || type.indexOf('Penalty') !== -1;
      goals.push({ clock: clock, scorer: scorer, team: team, assist: assistM ? assistM[1].trim() : '', pen: isPen, og: false, text: text });
    } else if (type === 'Own Goal') {
      var om = text.match(/Own Goal by ([^,]+),\s*([^.]+)\./);
      var player = om ? om[1].trim() : '';
      var ownTeam = om ? om[2].trim() : '';
      /* gol bunuh diri dihitung untuk tim lawan */
      var credited = '';
      if (ownTeam && normTeam(ownTeam) === normTeam(homeName)) credited = awayName;
      else if (ownTeam && normTeam(ownTeam) === normTeam(awayName)) credited = homeName;
      goals.push({ clock: clock, scorer: player, team: credited, assist: '', pen: false, og: true, text: text });
    } else if (type === 'Yellow Card' || type === 'Red Card' || type === 'Second Yellow Card') {
      var cm = text.match(/^(.+?) \((.+?)\) is shown the (.+?) card/);
      cards.push({
        clock: clock,
        player: cm ? cm[1].trim() : text,
        team: cm ? cm[2].trim() : '',
        kind: (/red/i.test(type) || /second yellow/i.test(type)) ? 'Kartu merah' : 'Kartu kuning'
      });
    } else if (type === 'Substitution') {
      var sm = text.match(/Substitution, ([^.]+)\. (.+) replaces (.+)\./);
      if (sm) subs.push({ clock: clock, team: sm[1].trim(), masuk: sm[2].trim(), keluar: sm[3].trim() });
    }
  });
  return { goals: goals, cards: cards, subs: subs };
}

function statRows(boxscore) {
  var teams = ((boxscore || {}).teams || []);
  if (teams.length < 2) return null;
  function bySide(side) {
    for (var i = 0; i < teams.length; i++) {
      if (teams[i].homeAway === side) return teams[i];
    }
    return teams[side === 'home' ? 0 : 1] || { statistics: [] };
  }
  function statMap(t) {
    var m = {};
    (t.statistics || []).forEach(function (s) { m[s.name] = s.displayValue; });
    return m;
  }
  var h = statMap(bySide('home'));
  var a = statMap(bySide('away'));
  var defs = [
    { name: 'possessionPct', label: 'Penguasaan bola' },
    { name: 'totalShots', label: 'Tembakan' },
    { name: 'shotsOnTarget', label: 'Tembakan tepat sasaran' },
    { name: 'wonCorners', label: 'Tendangan sudut' },
    { name: 'foulsCommitted', label: 'Pelanggaran' },
    { name: 'yellowCards', label: 'Kartu kuning' },
    { name: 'redCards', label: 'Kartu merah' },
    { name: 'accuratePasses', label: 'Umpan akurat' }
  ];
  return defs.filter(function (d) { return h[d.name] != null && a[d.name] != null; })
    .map(function (d) { return { label: d.label, home: h[d.name], away: a[d.name] }; });
}

function openMatch(eventId) {
  var ev = currentEvents.get(String(eventId));
  if (!ev) return;
  var league = state.league; /* bekukan liga saat modal dibuka */
  var backdrop = $('#modalBackdrop');
  var body = $('#modalBody');
  var home = compOf(ev, 'home');
  var away = compOf(ev, 'away');
  var hn = teamName(home), an = teamName(away);
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  body.innerHTML = '<div class="loading"><div class="spinner"></div>Memuat detail laga…</div>';

  function renderDetail(sum) {
    var venue = sum && sum.gameInfo && sum.gameInfo.venue;
    var venueTxt = venue ? (venue.fullName || venue.shortName || '') : '';
    if (venue && venue.address && venue.address.city) venueTxt += ' — ' + venue.address.city;
    if (sum && sum.gameInfo && sum.gameInfo.attendance) venueTxt += ' • Penonton: ' + Number(sum.gameInfo.attendance).toLocaleString('id-ID');
    var statusTxt = (ev.status && ev.status.type && ev.status.type.detail) || 'FT';

    var html = '<h2 id="modalTitle">' + esc(hn) + ' vs ' + esc(an) + '</h2>' +
      '<p class="modal-sub">' + esc(league.name) + ' • ' + esc(fmtDate(ev.date)) + ' • ' + esc(fmtTime(ev.date)) + (venueTxt ? ' • ' + esc(venueTxt) : '') + '</p>' +
      '<div class="modal-score">' +
        '<div class="team">' + (teamLogo(home) ? '<img src="' + esc(teamLogo(home)) + '" alt="">' : '') + '<span>' + esc(hn) + '</span></div>' +
        '<div class="big-score">' + esc(teamScore(home)) + ' - ' + esc(teamScore(away)) + '<small>' + esc(statusTxt) + '</small></div>' +
        '<div class="team">' + (teamLogo(away) ? '<img src="' + esc(teamLogo(away)) + '" alt="">' : '') + '<span>' + esc(an) + '</span></div>' +
      '</div>';

    if (!sum) {
      html += '<p class="note">Detail tidak tersedia saat ini — skor di atas tetap dari data live ESPN.</p>';
    } else {
      var parsed = parseKeyEvents(sum.keyEvents, hn, an);
      if (parsed.goals.length) {
        html += '<h3>Pencetak gol</h3><ul class="goal-list">' + parsed.goals.map(function (g) {
          var badge = g.pen ? '<span class="badge pen">Penalti</span>' : (g.og ? '<span class="badge og">Gol bunuh diri</span>' : '');
          var assist = g.assist ? ' <span style="color:var(--muted)">(assist: ' + esc(g.assist) + ')</span>' : '';
          return '<li><span class="min">' + esc(g.clock) + '</span>' + esc(g.scorer || 'Gol') +
            (g.team ? ' <span style="color:var(--muted)">(' + esc(g.team) + ')</span>' : '') + badge + assist + '</li>';
        }).join('') + '</ul>';
      } else {
        html += '<h3>Pencetak gol</h3><p class="note">Tidak ada gol tercatat untuk laga ini.</p>';
      }
      if (parsed.cards.length) {
        html += '<h3>Kartu</h3><ul class="event-list">' + parsed.cards.map(function (c) {
          return '<li><span class="min">' + esc(c.clock) + '</span>' + esc(c.player) +
            (c.team ? ' <span style="color:var(--muted)">(' + esc(c.team) + ')</span>' : '') + ' — ' + esc(c.kind) + '</li>';
        }).join('') + '</ul>';
      }
      if (parsed.subs.length) {
        html += '<h3>Pergantian pemain</h3><ul class="event-list">' + parsed.subs.map(function (s) {
          return '<li><span class="min">' + esc(s.clock) + '</span>' + esc(s.masuk) + ' masuk, ' + esc(s.keluar) + ' keluar' +
            ' <span style="color:var(--muted)">(' + esc(s.team) + ')</span></li>';
        }).join('') + '</ul>';
      }
      var stats = statRows(sum.boxscore);
      if (stats && stats.length) {
        html += '<h3>Statistik</h3>' + stats.map(function (st) {
          var hv = parseFloat(String(st.home).replace('%', '')) || 0;
          var av = parseFloat(String(st.away).replace('%', '')) || 0;
          var tot = hv + av;
          var hp = tot > 0 ? (hv / tot * 100) : 50;
          return '<div class="stat-row"><span class="val">' + esc(st.home) + '</span>' +
            '<span class="bar"><i class="home" style="width:' + hp.toFixed(1) + '%"></i><i class="away" style="width:' + (100 - hp).toFixed(1) + '%"></i></span>' +
            '<span class="val">' + esc(st.away) + '</span>' +
            '<span class="lbl">' + esc(st.label) + '</span></div>';
        }).join('');
      }
    }

    html += '<div class="modal-actions"><a href="' + esc(ytSearchUrl(hn, an)) + '" target="_blank" rel="noopener">&#9654; Tonton cuplikan di YouTube</a></div>';
    body.innerHTML = html;
  }

  var cacheKey = 'ler_sum_' + ev.id;
  var cached = getCache(cacheKey, SUMMARY_TTL);
  if (cached) { renderDetail(cached.data); return; }
  espnSummary(league.espn, ev.id)
    .then(function (sum) { setCache(cacheKey, sum); renderDetail(sum); })
    .catch(function () { renderDetail(null); });
}

function closeModal() {
  $('#modalBackdrop').hidden = true;
  document.body.style.overflow = '';
}

/* ---------------- orkestrasi tampilan ---------------- */
function loadCurrentView() {
  var league = state.league;
  var view = state.view;
  if (view === 'live') {
    showLoading('Memuat laga yang sedang berjalan…');
    loadLiveAll(false).then(function (r) {
      if (state.view !== view) return;
      setUpdated(r.ts);
      renderLive(r.data);
    }).catch(function (err) {
      if (state.view !== view) return;
      showError(err.message || 'Gagal memuat laga live.');
    });
  } else if (view === 'results') {
    showLoading('Memuat hasil ' + league.name + '…');
    loadResults(league).then(function (r) {
      if (state.league !== league || state.view !== view) return;
      setUpdated(r.ts);
      renderResults(r.data);
    }).catch(function (err) {
      if (state.league !== league || state.view !== view) return;
      showError(err.message || 'Gagal memuat hasil.');
    });
  } else if (view === 'fixtures') {
    showLoading('Memuat jadwal ' + league.name + '…');
    loadFixtures(league).then(function (r) {
      if (state.league !== league || state.view !== view) return;
      setUpdated(r.ts);
      renderFixtures(league, r.data);
    }).catch(function (err) {
      if (state.league !== league || state.view !== view) return;
      showError(err.message || 'Gagal memuat jadwal.');
    });
  } else {
    showLoading('Memuat klasemen ' + league.name + '…');
    loadTable(league).then(function (r) {
      if (state.league !== league || state.view !== view) return;
      setUpdated(r.ts);
      state.lastTable = r.data;
      state.lastTableLeague = league;
      renderTable(league, r.data);
      applyLiveToTable(league, r.data, false);
    }).catch(function (err) {
      if (state.league !== league || state.view !== view) return;
      /* jangan tampilkan pesan teknis mentah (mis. 'HTTP 403') ke pengguna */
      showError('Gagal memuat klasemen — periksa koneksi internet, lalu coba lagi.');
    });
  }
}

function buildLeagueTabs() {
  var nav = $('#leagueTabs');
  nav.innerHTML = LEAGUES.map(function (l) {
    return '<button type="button" data-league="' + l.id + '"' + (l.id === state.league.id ? ' class="active"' : '') + '>' + esc(l.name) + '</button>';
  }).join('');
  var active = nav.querySelector('button.active');
  if (active) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  updateTabsArrows();
}

/* Pilihan liga bisa digeser di web desktop: tombol panah + drag mouse +
   roda mouse vertikal dialihkan ke geser horizontal (scrollbar sengaja
   disembunyikan, jadi tanpa ini liga di kanan tidak terjangkau). */
function updateTabsArrows() {
  var nav = $('#leagueTabs'), prev = $('#tabsPrev'), next = $('#tabsNext');
  if (!nav || !prev || !next) return;
  var canScroll = nav.scrollWidth > nav.clientWidth + 1;
  prev.hidden = !canScroll || nav.scrollLeft <= 0;
  next.hidden = !canScroll || nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 1;
}

function initLeagueTabsScroll() {
  var nav = $('#leagueTabs'), prev = $('#tabsPrev'), next = $('#tabsNext');
  if (!nav) return;
  nav.addEventListener('scroll', updateTabsArrows, { passive: true });
  window.addEventListener('resize', updateTabsArrows);
  if (prev) prev.addEventListener('click', function () { nav.scrollBy({ left: -260, behavior: 'smooth' }); });
  if (next) next.addEventListener('click', function () { nav.scrollBy({ left: 260, behavior: 'smooth' }); });
  /* roda mouse: geser vertikal jadi horizontal di baris liga */
  nav.addEventListener('wheel', function (e) {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && nav.scrollWidth > nav.clientWidth) {
      e.preventDefault();
      nav.scrollLeft += e.deltaY;
    }
  }, { passive: false });
  /* drag dengan mouse (desktop) */
  var down = false, moved = false, startX = 0, startLeft = 0;
  nav.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button === 0) {
      down = true; moved = false; startX = e.clientX; startLeft = nav.scrollLeft;
      nav.classList.add('dragging');
    }
  });
  nav.addEventListener('pointermove', function (e) {
    if (!down) return;
    if (Math.abs(e.clientX - startX) > 5) moved = true;
    nav.scrollLeft = startLeft - (e.clientX - startX);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
    nav.addEventListener(ev, function () { down = false; nav.classList.remove('dragging'); });
  });
  /* seretan jangan sampai kepencet jadi ganti liga (capture, sebelum handler klik liga) */
  nav.addEventListener('click', function (e) {
    if (moved) { e.preventDefault(); e.stopImmediatePropagation(); moved = false; }
  }, true);
  updateTabsArrows();
}

function setView(view) {
  state.view = view;
  var btns = document.querySelectorAll('#viewTabs button');
  btns.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === view); });
  startLiveTimer();
  loadCurrentView();
}

function setLeague(id) {
  var found = null;
  LEAGUES.forEach(function (l) { if (l.id === id) found = l; });
  if (!found) return;
  state.league = found;
  buildLeagueTabs();
  loadCurrentView();
}

function init() {
  buildLeagueTabs();
  initLeagueTabsScroll();
  document.querySelectorAll('#viewTabs button').forEach(function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
  });
  $('#leagueTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-league]');
    if (btn) setLeague(btn.getAttribute('data-league'));
  });
  $('#content').addEventListener('click', function (e) {
    var retry = e.target.closest('[data-action="retry"]');
    if (retry) { loadCurrentView(); return; }
    var row = e.target.closest('[data-event-id]');
    if (row) openMatch(row.getAttribute('data-event-id'));
  });
  $('#content').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      var row = e.target.closest('[data-event-id]');
      if (row) openMatch(row.getAttribute('data-event-id'));
    }
  });
  $('#refreshBtn').addEventListener('click', function () {
    var l = state.league;
    clearCache('ler_' + l.id + '_results');
    clearCache('ler_' + l.id + '_fixtures');
    clearCache('ler_' + l.id + '_table');
    clearCache('ler_' + l.id + '_live');
    clearCache('ler_' + l.id + '_tsdb');
    clearCache('ler_live_all');
    clearCache('ler_ticker');
    setUpdated(null);
    $('#updatedAt').textContent = 'Memuat ulang…';
    loadTicker();
    loadCurrentView();
  });
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalBackdrop').addEventListener('click', function (e) {
    if (e.target === e.currentTarget) closeModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeModal();
  });
  loadTicker();
  loadCurrentView();
  /* isi badge jumlah laga live sekali saat halaman dibuka */
  loadLiveAll(false).then(function (r) { updateLiveBadge(r.data.length); }).catch(function () {});
}

document.addEventListener('DOMContentLoaded', init);
