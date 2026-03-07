/**
 * PHES Data Proxy Server v2
 * Run: node server.js
 * Open: http://localhost:3000
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 3000;

// ── Correct ONS full URL paths (www.ons.gov.uk + /data suffix)
// Format: https://www.ons.gov.uk/{path}/timeseries/{CODE}/{DATASET}/data
const ONS_URLS = {
  // Monetary & Fiscal
  'D7G7': 'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/d7g7/mm23/data',
  'CZBH': 'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data',
  'HF6X': 'https://www.ons.gov.uk/economy/governmentpublicsectorandtaxes/publicsectorfinance/timeseries/hf6x/pusf/data',
  // Labour
  'LF24': 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/employmentandemployeetypes/timeseries/lf24/lms/data',
  'MGSX': 'https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms/data',
  'KAI7': 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kai7/emp/data',
  'KAB9': 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kab9/emp/data',
  'LZVB': 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/labourproductivity/timeseries/lzvb/prdy/data',
  // Housing
  // UKSAA has no JSON timeseries API — handled as manual in ALL_AUTO below
  // GDP & Trade
  'IHXW': 'https://www.ons.gov.uk/economy/grossdomesticproductgdp/timeseries/ihxw/pn2/data',
  'IHYP': 'https://www.ons.gov.uk/economy/grossdomesticproductgdp/timeseries/ihyp/qna/data',
  'AA6H': 'https://www.ons.gov.uk/economy/nationalaccounts/balanceofpayments/timeseries/aa6h/pb/data',
  'J5II': 'https://www.ons.gov.uk/economy/governmentpublicsectorandtaxes/publicsectorfinance/timeseries/j5ii/pusf/data',
  // Population
  'UKPOP': 'https://www.ons.gov.uk/peoplepopulationandcommunity/populationandmigration/populationestimates/timeseries/ukpop/pop/data',
  // Demographics
  // Birth rate: ONS restructured birth datasets in 2023, no JSON timeseries API
  // G1 handled as manual — use Births in EW: birth registrations dataset (Excel)
};

// ── BoE CSV export URLs
const BOE_URLS = {
  // Correct BoE IADB CSV endpoint — confirmed working format
  'IUMABEDR': 'https://www.bankofengland.co.uk/boeapps/database/_iadb-FromShowColumns.asp?csv.x=yes&Datefrom=01/Jan/1975&Dateto=01/Dec/2025&SeriesCodes=IUMABEDR&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N',
  'LPMVWYX':  'https://www.bankofengland.co.uk/boeapps/database/_iadb-FromShowColumns.asp?csv.x=yes&Datefrom=01/Jan/1975&Dateto=01/Dec/2025&SeriesCodes=LPMVWYX&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N',
};

function httpsGet(reqUrl) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PHES-DataCollector/2.0)',
        'Accept': 'application/json, text/csv, */*',
      },
      timeout: 8000
    };
    const req = https.get(reqUrl, options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return httpsGet(res.headers.location).then(resolve).catch(reject);
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out after 8s')); });
  });
}

async function fetchONS(code) {
  const onsUrl = ONS_URLS[code.toUpperCase()];
  if (!onsUrl) return { ok: false, error: `No URL mapping for series ${code}` };

  console.log(`  [ONS] ${code} → ${onsUrl}`);
  try {
    const result = await httpsGet(onsUrl);
    if (result.status !== 200) return { ok: false, error: `HTTP ${result.status} from ${onsUrl}` };

    const json = JSON.parse(result.body);
    const years = json.years || [];
    const data = years
      .filter(y => parseInt(y.year) >= 1975 && parseInt(y.year) <= 2025)
      .map(y => ({ year: parseInt(y.year), value: parseFloat(y.value) }))
      .filter(y => !isNaN(y.value))
      .sort((a, b) => a.year - b.year);

    if (data.length === 0) return { ok: false, error: `Parsed OK but 0 annual records returned` };
    console.log(`  ✓ ${code}: ${data.length} records (${data[0].year}–${data[data.length-1].year})`);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function fetchBoE(code) {
  const boeUrl = BOE_URLS[code.toUpperCase()];
  if (!boeUrl) return { ok: false, error: `No URL mapping for BoE series ${code}` };

  console.log(`  [BoE] ${code}`);
  try {
    const result = await httpsGet(boeUrl);
    if (result.status !== 200) return { ok: false, error: `BoE HTTP ${result.status}` };

    // BoE CSVF=TN columnar CSV: "DATE","SERIESCODE" header, then date,value rows
    // Missing values shown as ".." — skip those
    const lines = result.body.split('\n');
    const rows = [];
    for (const line of lines) {
      const clean = line.replace(/"/g, '').trim();
      if (!clean || clean.startsWith('DATE') || clean.startsWith('\t')) continue;
      // Try comma first, then tab
      const cols = clean.includes(',') ? clean.split(',') : clean.split('\t');
      if (cols.length < 2) continue;
      const rawVal = (cols[1] || '').trim();
      if (!rawVal || rawVal === '..' || rawVal === 'n/a') continue;
      const val = parseFloat(rawVal);
      if (isNaN(val)) continue;
      const yearMatch = cols[0].trim().match(/\d{4}/);
      if (!yearMatch) continue;
      const year = parseInt(yearMatch[0]);
      if (year < 1975 || year > 2025) continue;
      rows.push({ year, value: val });
    }
    const byYear = {};
    for (const r of rows) {
      if (!byYear[r.year]) byYear[r.year] = [];
      byYear[r.year].push(r.value);
    }
    const data = Object.entries(byYear)
      .map(([y, vals]) => ({ year: parseInt(y), value: parseFloat((vals.reduce((a,b)=>a+b,0)/vals.length).toFixed(4)) }))
      .sort((a,b) => a.year - b.year);

    if (data.length === 0) return { ok: false, error: 'BoE returned no parseable data' };
    console.log(`  ✓ BoE ${code}: ${data.length} records`);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const ALL_AUTO = [
  { id:'A1', cat:'A', type:'boe', code:'IUMABEDR' },
  { id:'A2', cat:'A', type:'ons', code:'D7G7' },
  { id:'A3', cat:'A', type:'ons', code:'CZBH' },
  { id:'A4', cat:'A', type:'boe', code:'LPMVWYX' },
  { id:'A5', cat:'A', type:'ons', code:'HF6X' },
  { id:'B1', cat:'B', type:'ons', code:'LF24' },
  { id:'B2', cat:'B', type:'ons', code:'MGSX' },
  { id:'B3', cat:'B', type:'ons', code:'KAI7' },
  { id:'B4', cat:'B', type:'ons', code:'KAB9' },
  { id:'B6', cat:'B', type:'ons', code:'LZVB' },
  // C: all Housing metrics are manual (ONS HPI has no JSON timeseries API)
  { id:'D1', cat:'D', type:'ons', code:'IHXW' },
  { id:'D2', cat:'D', type:'ons', code:'IHYP' },
  { id:'D3', cat:'D', type:'ons', code:'AA6H' },
  { id:'D6', cat:'D', type:'ons', code:'J5II' },
  // D4, D5 Manufacturing/Services: manual (Blue Book Excel only)
  // E: all Social Outcomes are manual (DWP/NHS Excel only)
  { id:'F1', cat:'F', type:'ons', code:'UKPOP' },
  // F2 Robot density, F3 Automation Index: manual/derived
  // G1 Birth rate: ONS restructured 2023, JSON endpoint removed — manual Excel
  // G2 Home educated: DfE manual
];

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (pathname === '/' || pathname === '/index.html') {
    const htmlPath = path.join(__dirname, 'collector.html');
    if (fs.existsSync(htmlPath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(htmlPath));
    } else {
      res.writeHead(404);
      res.end('collector.html not found in same folder as server.js');
    }
    return;
  }

  if (pathname === '/api/ons') {
    const code = (parsed.query.code || '').toUpperCase();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(await fetchONS(code)));
    return;
  }

  if (pathname === '/api/boe') {
    const code = (parsed.query.code || '').toUpperCase();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(await fetchBoE(code)));
    return;
  }

  if (pathname === '/api/fetchcat') {
    const catFilter = parsed.query.cat;
    // ALL_AUTO already has cat field — filter directly
    const catMetrics = ALL_AUTO.filter(m => m.cat === catFilter);
    console.log(`\n── Category ${catFilter} fetch: ${catMetrics.length} metrics ──`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const results = {};
    for (const m of catMetrics) {
      results[m.id] = m.type === 'ons' ? await fetchONS(m.code) : await fetchBoE(m.code);
      await new Promise(r => setTimeout(r, 150));
    }
    res.end(JSON.stringify(results));
    return;
  }

  if (pathname === '/api/fetchall') {
    console.log('\n── Bulk fetch starting ──');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const results = {};
    for (const m of ALL_AUTO) {
      results[m.id] = m.type === 'ons' ? await fetchONS(m.code) : await fetchBoE(m.code);
      await new Promise(r => setTimeout(r, 150));
    }
    const ok = Object.values(results).filter(r=>r.ok).length;
    console.log(`── Bulk fetch done: ${ok}/${ALL_AUTO.length} succeeded ──\n`);
    res.end(JSON.stringify(results));
    return;
  }

  res.writeHead(404); res.end('Not found');
});

server.listen(PORT, () => {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║  PHES Proxy v2  ·  http://localhost:3000  ║');
  console.log('╚══════════════════════════════════════════╝\n');
  console.log('  Uses correct www.ons.gov.uk/timeseries URLs');
  console.log('  No API key required\n');
});
