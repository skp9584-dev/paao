// Node 20+. Env: GEMINI_API_KEY (optional if RSS fallback runs), GEMINI_MODEL (optional)
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const KEY = process.env.GEMINI_API_KEY || '';
const MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash'
].filter(Boolean);

const FILE = new URL('../vacancies.json', import.meta.url);
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST
const OFFICIAL = ['gov.in', 'nic.in', 'ac.in', 'ibps.in', 'sbi.co.in'];
const isOfficial = (h) => OFFICIAL.some((d) => h === d || h.endsWith('.' + d));

const QUERIES = [
  'Madhya Pradesh government recruitments (MPESB, MPPSC, MP High Court, MP Police, MPOnline) currently open with official notification URL and last date',
  'All-India central government recruitments (SSC, UPSC, Railway RRB, IBPS, SBI, India Post, Defence) currently open with official notification URL and last date',
  'Latest admit cards and results released recently by MPESB, MPPSC, SSC, UPSC, RRB, IBPS, SBI, India Post'
];

const RSS_FEEDS = [
  {
    scope: 'mp',
    dept: 'MP Govt / MPESB / MPPSC',
    url: 'https://news.google.com/rss/search?q=(MPESB+OR+MPPSC+OR+"MP+Police"+OR+MPOnline)+(recruitment+OR+vacancy+OR+admit+card+OR+result)&hl=en-IN&gl=IN&ceid=IN:en'
  },
  {
    scope: 'india',
    dept: 'All India (SSC / RRB / IBPS / UPSC)',
    url: 'https://news.google.com/rss/search?q=(SSC+OR+"Railway+RRB"+OR+IBPS+OR+UPSC+OR+"India+Post")+(recruitment+OR+vacancy+OR+admit+card+OR+result)&hl=en-IN&gl=IN&ceid=IN:en'
  }
];

const prompt = (q) => `Today is ${today} (IST). Using Google Search, find: ${q}.
Use ONLY official recruitment-board websites (.gov.in / .nic.in / ibps.in / sbi.co.in). Never guess.
Return ONLY a JSON array (no markdown), max 10 items, each:
{"title":"short Hindi + English title","department":"","scope":"mp|india","type":"job|admit|result","startDate":"YYYY-MM-DD or null","lastDate":"YYYY-MM-DD or null","feeGen":"","feeReserve":"","ageLimit":"","totalPosts":"","eligibility":"in Hindi","selectionProcess":"","officialUrl":"direct official URL"}
For type "job", lastDate must be >= ${today}.`;

const str = (v) => (typeof v === 'string' && v.trim() && !/^null$/i.test(v.trim())) ? v.trim() : null;
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
const keyOf = (i) =>
  'auto_' +
  createHash('sha1')
    .update(((i.department || '') + '|' + (i.title || '')).toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, ''))
    .digest('hex')
    .slice(0, 12);

async function alive(u) {
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    return res.ok;
  } catch {
    return false;
  }
}

async function clean(x) {
  const title = str(x.title);
  const department = str(x.department);
  if (!title || !department) return null;
  const type = ['job', 'admit', 'result'].includes(x.type) ? x.type : 'job';
  const expiryDate = date(x.lastDate);
  if (type === 'job' && (!expiryDate || expiryDate < today)) return null;

  let url;
  try {
    url = new URL(str(x.officialUrl));
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !isOfficial(url.hostname)) return null;

  const officialUrl = (await alive(url.href)) ? url.href : url.origin + '/';
  const NA = 'आधिकारिक नोटिफिकेशन देखें';
  return {
    title,
    department,
    scope: x.scope === 'mp' ? 'mp' : 'india',
    type,
    startDate: date(x.startDate) || today,
    expiryDate,
    feeGen: str(x.feeGen) || NA,
    feeReserve: str(x.feeReserve) || NA,
    ageLimit: str(x.ageLimit) || NA,
    totalPosts: str(x.totalPosts) || NA,
    eligibility: str(x.eligibility) || NA,
    selectionProcess: str(x.selectionProcess) || NA,
    officialUrl,
    source: 'auto'
  };
}

async function askGemini(q) {
  if (!KEY) throw new Error('No GEMINI_API_KEY');
  let lastErr = null;
  for (const model of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt(q) }] }],
          tools: [{ google_search: {} }],
          generationConfig: { temperature: 0 }
        })
      });
      if (!r.ok) {
        lastErr = new Error(`${model} -> ${r.status} ${(await r.text()).slice(0, 180)}`);
        continue;
      }
      const j = await r.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const m = text.match(/\[[\s\S]*\]/);
      return m ? JSON.parse(m[0]) : [];
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini failed');
}

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function detectType(title) {
  const t = title.toLowerCase();
  if (t.includes('admit card') || t.includes('hall ticket')) return 'admit';
  if (t.includes('result') || t.includes('merit') || t.includes('answer key')) return 'result';
  return 'job';
}

async function fetchFromRssFallback() {
  const out = [];
  const expDate = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  for (const feed of RSS_FEEDS) {
    try {
      const res = await fetch(feed.url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) continue;
      const xml = await res.text();
      const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
      for (const itemXml of items.slice(0, 6)) {
        const title = extractTag(itemXml, 'title').replace(/\s+-\s+[^-]+$/, '').trim();
        const link = extractTag(itemXml, 'link');
        if (!title || !link) continue;
        const type = detectType(title);
        out.push({
          title,
          department: feed.dept,
          scope: feed.scope,
          type,
          startDate: today,
          expiryDate: type === 'job' ? expDate : null,
          feeGen: 'आधिकारिक नोटिफिकेशन देखें',
          feeReserve: 'आधिकारिक नोटिफिकेशन देखें',
          ageLimit: 'आधिकारिक नोटिफिकेशन देखें',
          totalPosts: 'आधिकारिक नोटिफिकेशन देखें',
          eligibility: 'आधिकारिक नोटिफिकेशन देखें',
          selectionProcess: 'आधिकारिक नोटिफिकेशन देखें',
          officialUrl: link,
          source: 'auto'
        });
      }
    } catch (e) {
      console.warn('RSS fallback failed:', e.message);
    }
  }
  return out;
}

const old = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{"items":[]}'));
const fresh = [];
let geminiUsed = false;

for (const q of QUERIES) {
  try {
    const rows = await askGemini(q);
    for (const x of rows) {
      const c = await clean(x);
      if (c) fresh.push(c);
    }
    geminiUsed = true;
  } catch (e) {
    console.warn('Gemini query skipped:', e.message.slice(0, 200));
  }
}

if (!geminiUsed || fresh.length === 0) {
  console.log('Using RSS fallback for live vacancies...');
  const rssItems = await fetchFromRssFallback();
  fresh.push(...rssItems);
}

const map = new Map();
for (const i of old.items || []) map.set(i.id, i);
for (const c of fresh) {
  const id = keyOf(c);
  const prev = map.get(id);
  map.set(id, {
    ...c,
    id,
    firstSeen: prev?.firstSeen || today,
    startDate: c.startDate || prev?.startDate || today
  });
}

const cutoff = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 10);
const items = [...map.values()]
  .filter((i) => (i.type === 'job' ? !i.expiryDate || i.expiryDate >= today : (i.firstSeen || today) >= cutoff))
  .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

await writeFile(FILE, JSON.stringify({ generatedAt: new Date().toISOString(), items }, null, 2) + '\n');
console.log(`Saved ${items.length} active vacancies to vacancies.json`);
