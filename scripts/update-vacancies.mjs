// Node 20+. Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional)
// Finds currently-open MP + India govt vacancies via Gemini + Google Search,
// keeps only items with an official-domain link and a valid future last date,
// removes expired ones, and writes vacancies.json.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FILE = new URL('../vacancies.json', import.meta.url);
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST
const OFFICIAL = ['gov.in', 'nic.in', 'ac.in', 'ibps.in', 'sbi.co.in'];
const isOfficial = h => OFFICIAL.some(d => h === d || h.endsWith('.' + d));
if (!KEY) { console.error('GEMINI_API_KEY missing'); process.exit(1); }

const QUERIES = [
  'Madhya Pradesh government recruitments (MPESB, MPPSC, MP High Court, MP Police, MPOnline, MP universities, MP health dept) whose online application is OPEN right now',
  'All-India central government recruitments (SSC, UPSC, Railway RRB, IBPS, SBI, LIC, India Post, defence/Agniveer, KVS/NVS, CTET) whose online application is OPEN right now',
  'Admit cards and results released in the last 15 days by MPESB, MPPSC, SSC, UPSC, RRB, IBPS, SBI, India Post'
];
const prompt = q => `Today is ${today} (IST). Using Google Search, find: ${q}.
Use ONLY official recruitment-board websites and their official notifications. Never guess.
Return ONLY a JSON array (no markdown, no commentary), max 12 items, each:
{"title":"short Hindi + English title","department":"","scope":"mp|india","type":"job|admit|result","startDate":"YYYY-MM-DD or null","lastDate":"YYYY-MM-DD or null","feeGen":"","feeReserve":"","ageLimit":"","totalPosts":"","eligibility":"in Hindi","selectionProcess":"","officialUrl":"direct official notification or apply-page URL"}
If a value is not stated in the official notification use null. Never invent dates, fees or post counts.
For type "job", lastDate is mandatory: skip the item if you cannot find it.`;

async function ask(q) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt(q) }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0 } })
  });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  const j = await r.json();
  const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  const m = text.match(/\[[\s\S]*\]/);
  return m ? JSON.parse(m[0]) : [];
}

const str = v => (typeof v === 'string' && v.trim() && !/^null$/i.test(v.trim())) ? v.trim() : null;
const date = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
const keyOf = i => 'auto_' + createHash('sha1').update((i.department + '|' + i.title).toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '')).digest('hex').slice(0, 12);

async function alive(u) {
  try { return (await fetch(u, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0' } })).ok; } catch { return false; }
}

async function clean(x) {
  const title = str(x.title), department = str(x.department);
  if (!title || !department) return null;
  const type = ['job', 'admit', 'result'].includes(x.type) ? x.type : 'job';
  const expiryDate = date(x.lastDate);
  if (type === 'job' && (!expiryDate || expiryDate < today)) return null;
  let url; try { url = new URL(str(x.officialUrl)); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || !isOfficial(url.hostname)) return null;
  const officialUrl = (await alive(url.href)) ? url.href : url.origin + '/';
  const NA = 'आधिकारिक नोटिफिकेशन देखें';
  return {
    title, department, scope: x.scope === 'mp' ? 'mp' : 'india', type,
    startDate: date(x.startDate), expiryDate,
    feeGen: str(x.feeGen) || NA, feeReserve: str(x.feeReserve) || NA, ageLimit: str(x.ageLimit) || NA,
    totalPosts: str(x.totalPosts) || NA, eligibility: str(x.eligibility) || NA,
    selectionProcess: str(x.selectionProcess) || NA, officialUrl, source: 'auto'
  };
}

const old = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{"items":[]}'));
const fresh = []; let okCalls = 0;
for (const q of QUERIES) {
  try { for (const x of await ask(q)) { const c = await clean(x); if (c) fresh.push(c); } okCalls++; }
  catch (e) { console.warn('Query failed:', e.message.slice(0, 300)); }
}
if (!okCalls) { console.error('All queries failed; keeping old vacancies.json'); process.exit(1); }

const map = new Map();
for (const i of old.items || []) map.set(i.id, i);
for (const c of fresh) { const id = keyOf(c); const prev = map.get(id); map.set(id, { ...c, id, firstSeen: prev?.firstSeen || today, startDate: c.startDate || prev?.startDate || today }); }
const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
const items = [...map.values()]
  .filter(i => i.type === 'job' ? i.expiryDate >= today : (i.firstSeen || today) >= cutoff)
  .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

await writeFile(FILE, JSON.stringify({ generatedAt: new Date().toISOString(), items }, null, 1));
console.log(`New valid: ${fresh.length}, total live: ${items.length}`);
