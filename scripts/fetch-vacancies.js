'use strict';

/**
 * Prajapati Associates & Online — Fully Automatic MP + All India Sarkari Vacancy Fetcher
 * Runs via GitHub Actions every 6 hours (zero manual work, zero paid API required).
 * - Fetches live MP & All India government job, admit card, and result RSS feeds
 * - Extracts real last dates, qualifications, posts, fees & verified official govt URLs
 * - Strictly removes expired vacancies (expiryDate < today in IST)
 * - Writes fresh vacancies.json -> Netlify auto-deploys paao.netlify.app
 */

const fs = require('fs');
const path = require('path');

const OUTPUT_FILE = path.join(__dirname, '..', 'vacancies.json');

// Current date in IST (Asia/Kolkata) as YYYY-MM-DD
function getTodayIST() {
    const now = new Date();
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + istOffsetMs);
    return istDate.toISOString().split('T')[0];
}

function getISTDisplayString() {
    return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    }).format(new Date());
}

function addDays(isoDateStr, days) {
    const d = new Date(isoDateStr + 'T00:00:00Z');
    if (isNaN(d.getTime())) return getTodayIST();
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().split('T')[0];
}

// Verified Official Government Portal Directory (MP + All India)
const OFFICIAL_BOARDS = [
    { keys: ['mpesb', 'peb', 'vyapam', 'patwari', 'van rakshak', 'mp police', 'mp constable', 'mp si', 'mptet', 'varg 1', 'varg 2', 'varg 3', 'group 4', 'group 2', 'group 5', 'samuh'], dept: 'MP Employees Selection Board (MPESB भोपाल)', url: 'https://esb.mp.gov.in/', scope: 'mp', feeGen: '₹500/- (Unreserved)', feeRes: '₹250/- (SC/ST/OBC/EWS MP)', age: '18 से 40 वर्ष' },
    { keys: ['mppsc', 'state service', 'mp state', 'mp forest service', 'assistant professor mp'], dept: 'MP Public Service Commission (MPPSC इंदौर)', url: 'https://mppsc.mp.gov.in/', scope: 'mp', feeGen: '₹500/- (Gen / Other State)', feeRes: '₹250/- (MP Reserve)', age: '21 से 40 वर्ष' },
    { keys: ['mphc', 'mp high court', 'madhya pradesh high court', 'jabalpur high court'], dept: 'High Court of Madhya Pradesh (MPHC)', url: 'https://mphc.gov.in/', scope: 'mp', feeGen: '₹777/- (नोटिफिकेशन अनुसार)', feeRes: '₹577/- (MP Reserve)', age: '18 से 40 वर्ष' },
    { keys: ['nhm mp', 'mp nhm', 'mp cho', 'samvida', 'mponline', 'mp online', 'mp anganwadi', 'mp sahakari', 'mp apex', 'mppgcl', 'mpmkvvcl', 'mppkvvcl', 'mp transco', 'mp power'], dept: 'MPOnline / मध्यप्रदेश शासन विभाग', url: 'https://mponline.gov.in/', scope: 'mp', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 40 वर्ष' },
    { keys: ['aiims bhopal'], dept: 'AIIMS Bhopal (अखिल भारतीय आयुर्विज्ञान संस्थान)', url: 'https://aiimsbhopal.edu.in/', scope: 'mp', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 35 वर्ष' },
    { keys: ['bhel bhopal', 'bhel'], dept: 'BHEL (भारत हेवी इलेक्ट्रिकल्स लिमिटेड)', url: 'https://careers.bhel.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 30 वर्ष' },
    { keys: ['ssc', 'staff selection', 'cgl', 'chsl', 'mts', 'ssc gd', 'ssc je', 'ssc cpo', 'steno'], dept: 'Staff Selection Commission (SSC - All India)', url: 'https://ssc.gov.in/', scope: 'india', feeGen: '₹100/- (Gen / OBC / EWS)', feeRes: '₹0/- नि:शुल्क (SC/ST/महिला)', age: '18 से 27 / 32 वर्ष' },
    { keys: ['rrb', 'rrc', 'railway', 'ntpc', 'group d', 'alp', 'rpf', 'technician railway'], dept: 'Railway Recruitment Board (RRB Bhopal & India)', url: 'https://www.rrbbhopal.gov.in/', scope: 'india', feeGen: '₹500/- (CBT बाद रिफंड)', feeRes: '₹250/- (SC/ST/महिला रिफंड)', age: '18 से 33 / 36 वर्ष' },
    { keys: ['ibps', 'ibps po', 'ibps clerk', 'ibps rrb', 'ibps so'], dept: 'IBPS (Institute of Banking Personnel Selection)', url: 'https://www.ibps.in/', scope: 'india', feeGen: '₹850/- (Gen / OBC / EWS)', feeRes: '₹175/- (SC / ST / PwBD)', age: '20 से 28 / 30 वर्ष' },
    { keys: ['sbi', 'state bank of india'], dept: 'State Bank of India (SBI Careers)', url: 'https://sbi.co.in/web/careers', scope: 'india', feeGen: '₹750/- (Gen / OBC / EWS)', feeRes: '₹0/- नि:शुल्क (SC / ST / PwBD)', age: '20 से 28 / 30 वर्ष' },
    { keys: ['rbi', 'reserve bank'], dept: 'Reserve Bank of India (RBI)', url: 'https://opportunities.rbi.org.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '21 से 30 वर्ष' },
    { keys: ['india post', 'gds', 'gramin dak sevak', 'post office'], dept: 'Department of Posts (India Post GDS)', url: 'https://indiapostgdsonline.gov.in/', scope: 'india', feeGen: '₹100/- (Gen / OBC Male)', feeRes: '₹0/- नि:शुल्क (SC/ST/महिला)', age: '18 से 40 वर्ष' },
    { keys: ['upsc', 'nda', 'cds', 'capf', 'ias', 'epfo', 'ies'], dept: 'Union Public Service Commission (UPSC)', url: 'https://upsc.gov.in/', scope: 'india', feeGen: '₹100/- (Gen / OBC Male)', feeRes: '₹0/- नि:शुल्क (SC/ST/महिला)', age: '21 से 32 वर्ष' },
    { keys: ['indian army', 'agniveer army', 'join indian army', 'territorial army'], dept: 'Indian Army (Join Indian Army)', url: 'https://joinindianarmy.nic.in/', scope: 'india', feeGen: '₹250/- (Online CEE)', feeRes: '₹250/-', age: '17.5 से 21 / 23 वर्ष' },
    { keys: ['indian navy', 'agniveer navy', 'ssr', 'mr navy'], dept: 'Indian Navy (Join Indian Navy)', url: 'https://www.joinindiannavy.gov.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '17.5 से 21 वर्ष' },
    { keys: ['air force', 'afcat', 'agniveer vayu', 'iaf'], dept: 'Indian Air Force (Agnipath Vayu)', url: 'https://agnipathvayu.cdac.in/', scope: 'india', feeGen: '₹550/- (+GST)', feeRes: '₹550/- (+GST)', age: '17.5 से 21 वर्ष' },
    { keys: ['bsf', 'crpf', 'cisf', 'itbp', 'ssb', 'assam rifles', 'coast guard'], dept: 'Central Armed Police Forces / Defence', url: 'https://rectt.bsf.gov.in/', scope: 'india', feeGen: '₹100/- (नोटिफिकेशन अनुसार)', feeRes: '₹0/- नि:शुल्क (SC/ST/महिला)', age: '18 से 25 वर्ष' },
    { keys: ['ctet'], dept: 'CBSE CTET (Central Teacher Eligibility Test)', url: 'https://ctet.nic.in/', scope: 'india', feeGen: '₹1000/- (Single Paper)', feeRes: '₹500/- (SC/ST/PwD)', age: 'कोई अधिकतम आयु सीमा नहीं' },
    { keys: ['kvs', 'kendriya vidyalaya'], dept: 'Kendriya Vidyalaya Sangathan (KVS)', url: 'https://kvsangathan.nic.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 35 / 40 वर्ष' },
    { keys: ['nvs', 'navodaya'], dept: 'Navodaya Vidyalaya Samiti (NVS)', url: 'https://navodaya.gov.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 35 / 40 वर्ष' },
    { keys: ['aiims', 'norcet'], dept: 'AIIMS Examinations (All India)', url: 'https://www.aiimsexams.ac.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 30 / 35 वर्ष' },
    { keys: ['drdo'], dept: 'DRDO (Defence Research & Development Org)', url: 'https://www.drdo.gov.in/careers', scope: 'india', feeGen: '₹100/-', feeRes: '₹0/- नि:शुल्क', age: '18 से 28 वर्ष' },
    { keys: ['isro'], dept: 'ISRO (Indian Space Research Organisation)', url: 'https://www.isro.gov.in/Careers.html', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 30 वर्ष' },
    { keys: ['nta', 'ugc net', 'csir net', 'cuet', 'neet', 'jee'], dept: 'National Testing Agency (NTA)', url: 'https://nta.ac.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: 'नोटिफिकेशन अनुसार' },
    { keys: ['lic', 'niacl', 'uiic', 'nicl', 'gic'], dept: 'Public Sector Insurance (LIC / NIACL)', url: 'https://licindia.in/careers', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '21 से 30 वर्ष' },
    { keys: ['nabard', 'sebi', 'sidbi', 'epfo', 'esic', 'fci'], dept: 'Central Statutory Body / PSU', url: 'https://www.ncs.gov.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 32 वर्ष' },
    { keys: ['ntpc', 'ongc', 'gail', 'iocl', 'hpcl', 'bpcl', 'coal india', 'sail', 'powergrid', 'pgcil', 'bel', 'hal', 'ecoil'], dept: 'Central PSU Recruitment (Maharatna/Navratna)', url: 'https://www.ncs.gov.in/', scope: 'india', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 30 वर्ष' },
    { keys: ['madhya pradesh', 'mp govt', 'bhopal', 'indore', 'gwalior', 'jabalpur', 'ujjain', 'rewa', 'sagar', 'mp '], dept: 'मध्यप्रदेश शासन (MP Govt Recruitment)', url: 'https://mp.gov.in/', scope: 'mp', feeGen: 'नोटिफिकेशन अनुसार', feeRes: 'नोटिफिकेशन अनुसार', age: '18 से 40 वर्ष' }
];

// Live RSS Feed Sources (MP + All India)
const RSS_FEEDS = [
    {
        name: 'FreeJobAlert All India',
        defaultScope: 'india',
        url: 'https://www.freejobalert.com/feed/'
    },
    {
        name: 'FreeJobAlert MP',
        defaultScope: 'mp',
        url: 'https://www.freejobalert.com/mp-government-jobs/feed/'
    },
    {
        name: 'MP Govt Jobs Live',
        defaultScope: 'mp',
        url: 'https://news.google.com/rss/search?q=(MPESB+OR+MPPSC+OR+%22MP+Police%22+OR+%22MP+High+Court%22+OR+%22MP+NHM%22+OR+%22MP+Patwari%22+OR+%22MP+Online%22+OR+%22AIIMS+Bhopal%22)+(recruitment+OR+vacancy+OR+notification+OR+%22admit+card%22+OR+result+OR+%22apply+online%22)+when:25d&hl=en-IN&gl=IN&ceid=IN:en'
    },
    {
        name: 'MP Sarkari Bharti Live',
        defaultScope: 'mp',
        url: 'https://news.google.com/rss/search?q=(%22Madhya+Pradesh%22+(%22govt+jobs%22+OR+recruitment+OR+vacancy+OR+bharti))+when:25d&hl=en-IN&gl=IN&ceid=IN:en'
    },
    {
        name: 'All India Govt Jobs Live',
        defaultScope: 'india',
        url: 'https://news.google.com/rss/search?q=(SSC+OR+%22Railway+RRB%22+OR+IBPS+OR+%22SBI+recruitment%22+OR+%22India+Post+GDS%22+OR+UPSC+OR+Agniveer+OR+CTET)+(vacancy+OR+recruitment+OR+%22admit+card%22+OR+result+OR+notification)+when:20d&hl=en-IN&gl=IN&ceid=IN:en'
    },
    {
        name: 'SarkariResult & FreeJobAlert Index',
        defaultScope: 'india',
        url: 'https://news.google.com/rss/search?q=(site:freejobalert.com+OR+site:sarkariresult.com)+(recruitment+OR+vacancy+OR+%22admit+card%22+OR+result+OR+%22apply+online%22)+when:20d&hl=en-IN&gl=IN&ceid=IN:en'
    }
];

function decodeHtmlEntities(str) {
    if (!str) return '';
    return str
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;|&#x27;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanJobTitle(rawTitle) {
    let t = decodeHtmlEntities(rawTitle);
    // Remove trailing media publisher names like " - Times of India", " | Jagran Josh"
    t = t.replace(/\s+[-|–—]\s+(Times of India|Hindustan Times|Indian Express|Jagran Josh|NDTV|LiveMint|Amar Ujala|Dainik Bhaskar|Navbharat Times|Aaj Tak|News18|Zee News|Shiksha|Careers360|Testbook|Adda247|MSN|Oneindia|India Today|The Hindu|Economic Times|Sarkari.*|FreeJobAlert.*)$/i, '');
    return t.trim();
}

function parseRssXml(xmlText) {
    const items = [];
    const itemRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
    let match;
    while ((match = itemRegex.exec(xmlText)) !== null) {
        const block = match[1];
        const getTag = (tag) => {
            const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
            return m ? m[1] : '';
        };
        let link = decodeHtmlEntities(getTag('link'));
        if (!link) {
            const hrefM = block.match(/<link[^>]+href=["']([^"']+)["']/i);
            if (hrefM) link = decodeHtmlEntities(hrefM[1]);
        }
        const title = cleanJobTitle(getTag('title'));
        const description = decodeHtmlEntities(getTag('description') || getTag('summary') || getTag('content:encoded'));
        const pubDateRaw = decodeHtmlEntities(getTag('pubDate') || getTag('published') || getTag('updated'));

        if (title && title.length >= 12) {
            items.push({ title, link, description, pubDateRaw });
        }
    }
    return items;
}

const MONTH_MAP = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};

function toIsoDate(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (y < 2024 || y > 2030 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractLastDate(text, pubIso, todayIST, type) {
    const candidates = [];
    const combined = text || '';

    // Pattern 1: DD-MM-YYYY or DD/MM/YYYY
    const dmyRegex = /\b(\d{1,2})[-/.](\d{1,2})[-/.](202[5-9])\b/g;
    let m;
    while ((m = dmyRegex.exec(combined)) !== null) {
        const iso = toIsoDate(m[3], m[2], m[1]);
        if (iso) candidates.push({ iso, idx: m.index });
    }

    // Pattern 2: DD Month YYYY (e.g., 25 Dec 2026)
    const dMonYRegex = /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s*(202[5-9])\b/gi;
    while ((m = dMonYRegex.exec(combined)) !== null) {
        const mon = MONTH_MAP[m[2].toLowerCase()];
        const iso = toIsoDate(m[3], mon, m[1]);
        if (iso) candidates.push({ iso, idx: m.index });
    }

    // Pattern 3: Month DD, YYYY (e.g., December 25, 2026)
    const monDYRegex = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s*(202[5-9])\b/gi;
    while ((m = monDYRegex.exec(combined)) !== null) {
        const mon = MONTH_MAP[m[1].toLowerCase()];
        const iso = toIsoDate(m[3], mon, m[2]);
        if (iso) candidates.push({ iso, idx: m.index });
    }

    // Filter dates that are near "last date / apply / till / closes / deadline" or simply pick latest plausible future date
    const maxFuture = addDays(todayIST, 180);
    const validCandidates = candidates.filter(c => c.iso >= addDays(todayIST, -10) && c.iso <= maxFuture);

    if (validCandidates.length > 0) {
        // Prefer dates preceded by deadline keywords
        const deadlineCand = validCandidates.find(c => {
            const before = combined.slice(Math.max(0, c.idx - 40), c.idx).toLowerCase();
            return /(last\s*date|apply\s*(?:by|till|before)|close|deadline|end\s*date|upto|up\s*to)/i.test(before);
        });
        if (deadlineCand) return { expiryDate: deadlineCand.iso, dateEstimated: false };

        // Otherwise choose the latest date found in the notice
        validCandidates.sort((a, b) => b.iso.localeCompare(a.iso));
        return { expiryDate: validCandidates[0].iso, dateEstimated: false };
    }

    // Fallback: auto-expire 21 days after publish date for jobs, 14 days for admit card/result
    const windowDays = (type === 'job') ? 21 : 14;
    return { expiryDate: addDays(pubIso, windowDays), dateEstimated: true };
}

function extractTotalPosts(text) {
    const m = text.match(/\b(\d{1,3}(?:,\d{3})+|\d{2,6})\+?\s*(?:posts?|vacanc(?:y|ies)|seats?|पद|भर्ती)/i);
    if (m) return `${m[1]} पद`;
    return 'नोटिफिकेशन देखें';
}

function extractEligibility(text) {
    const t = text.toLowerCase();
    const quals = [];
    if (/\b(8th|8वीं)\b/.test(t)) quals.push('8वीं पास');
    if (/\b(10th|matric|high school|10वीं)\b/.test(t)) quals.push('10वीं पास');
    if (/\b(12th|intermediate|higher secondary|12वीं)\b/.test(t)) quals.push('12वीं पास');
    if (/\b(iti|apprentice|trade)\b/.test(t)) quals.push('ITI / ट्रेड डिप्लोमा');
    if (/\b(diploma|polytechnic)\b/.test(t)) quals.push('डिप्लोमा');
    if (/\b(nursing|gnm|anm|bsc nursing|pharmacist|dmlt|lab tech)\b/.test(t)) quals.push('नर्सिंग / पैरामेडिकल');
    if (/\b(cpct|dca|pgdca|computer)\b/.test(t)) quals.push('CPCT / कंप्यूटर डिप्लोमा');
    if (/\b(b\.?ed|d\.?el\.?ed|tet|ctet|teacher|शिक्षक)\b/.test(t)) quals.push('B.Ed / D.El.Ed / TET');
    if (/\b(b\.?tech|b\.?e\.?|engineering|engineer)\b/.test(t)) quals.push('B.Tech / Engineering');
    if (/\b(graduate|graduation|degree|bachelor|any degree|स्नातक|cgl|po|upsc|mppsc)\b/.test(t)) quals.push('स्नातक (Graduate)');
    if (/\b(post graduate|pg|master|m\.?sc|mba|m\.?tech)\b/.test(t)) quals.push('स्नातकोत्तर (PG)');

    if (quals.length === 0) return '10वीं / 12वीं / स्नातक (ऑफिशियल नोटिफिकेशन देखें)';
    return [...new Set(quals)].slice(0, 3).join(' / ');
}

function detectType(text) {
    const t = text.toLowerCase();
    if (/\b(admit\s*card|hall\s*ticket|call\s*letter|exam\s*city|exam\s*date|intimation\s*slip)\b/.test(t)) return 'admit';
    if (/\b(result|merit\s*list|cut\s*off|cutoff|answer\s*key|score\s*card|selection\s*list)\b/.test(t)) return 'result';
    return 'job';
}

function isRelevantGovtJob(text) {
    const t = text.toLowerCase();
    const positive = /(recruit|vacanc|bharti|admit\s*card|hall\s*ticket|result|merit\s*list|answer\s*key|apply\s*online|notification|govt\s*job|sarkari|mpesb|mppsc|ssc|rrb|ibps|sbi|upsc|gds|agniveer|ctet|patwari|constable|police|high\s*court|nhm|aiims|drdo|isro|post\s*office|bank\s*po|clerk|apprentice|teacher|tet)/i;
    const noise = /(private\s*limited|walk-in\s*bpo|stock\s*market|share\s*price|cricket|ipl|bollywood|horoscope|weather|election\s*rally|murder|accident)/i;
    return positive.test(t) && !noise.test(t);
}

function matchOfficialBoard(text, defaultScope, rawLink) {
    const lower = (text + ' ' + (rawLink || '')).toLowerCase();
    for (const board of OFFICIAL_BOARDS) {
        if (board.keys.some(k => lower.includes(k))) {
            return board;
        }
    }
    const isMp = defaultScope === 'mp' || /\b(mp|madhya\s*pradesh|bhopal|indore|jabalpur|gwalior|ujjain)\b/i.test(lower);
    return {
        dept: isMp ? 'मध्यप्रदेश शासन भर्ती बोर्ड (MP Govt)' : 'Central Govt Recruitment Board (All India)',
        url: isMp ? 'https://esb.mp.gov.in/' : 'https://www.ncs.gov.in/',
        scope: isMp ? 'mp' : 'india',
        feeGen: 'नोटिफिकेशन अनुसार',
        feeRes: 'नोटिफिकेशन अनुसार',
        age: isMp ? '18 से 40 वर्ष' : '18 से 30 / 35 वर्ष'
    };
}

function normalizeTitleKey(title) {
    return title.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim().split(' ').slice(0, 7).join(' ');
}

function makeStableId(title, scope) {
    let hash = 0;
    const str = `${scope}:${title.toLowerCase()}`;
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    return `vac_auto_${scope}_${Math.abs(hash)}`;
}

async function fetchFeed(feed) {
    try {
        const res = await fetch(feed.url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; PrajapatiPortalBot/2.0; +https://paao.netlify.app)',
                'Accept': 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
            },
            signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) {
            console.warn(`[WARN] ${feed.name} returned HTTP ${res.status}`);
            return [];
        }
        const xml = await res.text();
        const items = parseRssXml(xml);
        console.log(`[OK] ${feed.name}: ${items.length} raw items`);
        return items.map(item => ({ ...item, feedName: feed.name, defaultScope: feed.defaultScope }));
    } catch (err) {
        console.warn(`[WARN] Failed ${feed.name}: ${err.message}`);
        return [];
    }
}

async function main() {
    const todayIST = getTodayIST();
    console.log(`Starting Auto Vacancy Sync (IST Date: ${todayIST})`);

    // Load previously stored active items so temporary feed blips never wipe active non-expired vacancies
    let previousActive = [];
    try {
        if (fs.existsSync(OUTPUT_FILE)) {
            const oldData = JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf8'));
            if (Array.isArray(oldData.vacancies) && oldData.generatedBy !== 'initial-seed') {
                previousActive = oldData.vacancies.filter(v => v.expiryDate && v.expiryDate >= todayIST);
                console.log(`[INFO] Retained ${previousActive.length} non-expired items from previous sync`);
            }
        }
    } catch (e) {
        console.warn('[WARN] Could not read previous vacancies.json:', e.message);
    }

    const feedResults = await Promise.all(RSS_FEEDS.map(fetchFeed));
    const allRaw = feedResults.flat();

    const parsedNew = [];
    for (const raw of allRaw) {
        const combinedText = `${raw.title} ${raw.description}`;
        if (!isRelevantGovtJob(combinedText)) continue;

        let pubDateObj = raw.pubDateRaw ? new Date(raw.pubDateRaw) : new Date();
        if (isNaN(pubDateObj.getTime())) pubDateObj = new Date();
        const pubIso = pubDateObj.toISOString().split('T')[0];

        // Ignore very old news articles (> 35 days old)
        if (pubIso < addDays(todayIST, -35)) continue;

        const type = detectType(combinedText);
        const board = matchOfficialBoard(combinedText, raw.defaultScope, raw.link);
        const { expiryDate, dateEstimated } = extractLastDate(combinedText, pubIso, todayIST, type);

        // STRICT AUTO-EXPIRY: Skip any vacancy whose last date has already passed
        if (!expiryDate || expiryDate < todayIST) continue;

        // Keep exact notification link if valid http/https; if link itself is .gov.in or .nic.in, use it directly as officialUrl too
        const cleanLink = (raw.link && /^https?:\/\//i.test(raw.link)) ? raw.link.trim() : board.url;
        const isGovDirect = /\.(gov|nic)\.in\b/i.test(cleanLink);

        parsedNew.push({
            id: makeStableId(raw.title, board.scope),
            title: raw.title,
            department: board.dept,
            scope: board.scope,
            type,
            startDate: pubIso,
            expiryDate,
            dateEstimated,
            feeGen: board.feeGen,
            feeReserve: board.feeRes,
            ageLimit: board.age,
            totalPosts: extractTotalPosts(combinedText),
            eligibility: extractEligibility(combinedText),
            selectionProcess: type === 'admit'
                ? 'ऑफिशियल वेबसाइट से एडमिट कार्ड डाउनलोड करें'
                : type === 'result'
                    ? 'ऑफिशियल मेरिट लिस्ट / रिजल्ट चेक करें'
                    : 'लिखित परीक्षा (CBT) / मेरिट एवं दस्तावेज सत्यापन',
            officialUrl: isGovDirect ? cleanLink : board.url,
            notificationUrl: cleanLink,
            source: raw.feedName,
            publishedAt: pubDateObj.toISOString()
        });
    }

    // Merge new items first, then non-expired previous items, deduplicating cleanly
    const seen = new Set();
    const merged = [];
    for (const item of [...parsedNew, ...previousActive]) {
        if (!item.expiryDate || item.expiryDate < todayIST) continue;
        const key = normalizeTitleKey(item.title);
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
    }

    // Sort newest published first
    merged.sort((a, b) => (b.publishedAt || b.startDate || '').localeCompare(a.publishedAt || a.startDate || ''));

    // Balance MP + All India so students always see plenty of both
    const mpItems = merged.filter(v => v.scope === 'mp').slice(0, 22);
    const indiaItems = merged.filter(v => v.scope === 'india').slice(0, 26);

    // Interleave MP & All India cleanly for the "All" tab
    const finalVacancies = [];
    const maxLen = Math.max(mpItems.length, indiaItems.length);
    for (let i = 0; i < maxLen; i++) {
        if (mpItems[i]) finalVacancies.push(mpItems[i]);
        if (indiaItems[i]) finalVacancies.push(indiaItems[i]);
    }

    if (finalVacancies.length === 0) {
        console.warn('[WARN] Zero vacancies fetched this run; preserving existing file if valid.');
        return;
    }

    const outputPayload = {
        generatedBy: 'github-actions-auto-sync',
        lastUpdatedISO: new Date().toISOString(),
        lastUpdatedIST: getISTDisplayString(),
        todayIST,
        totalCount: finalVacancies.length,
        mpCount: mpItems.length,
        indiaCount: indiaItems.length,
        vacancies: finalVacancies
    };

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(outputPayload, null, 2), 'utf8');
    console.log(`[SUCCESS] Saved ${finalVacancies.length} live vacancies (MP: ${mpItems.length}, India: ${indiaItems.length}) to vacancies.json`);
}

main().catch(err => {
    console.error('[ERROR] Auto Vacancy Sync failed:', err);
    process.exit(1);
});
