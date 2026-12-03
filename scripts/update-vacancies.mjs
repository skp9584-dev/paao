import fs from 'node:fs';

// 100% Free RSS Feeds (No API Key, No Billing Needed)
const FEEDS = [
  {
    scope: 'mp',
    dept: 'MP Govt / MPESB / MPPSC',
    url: 'https://news.google.com/rss/search?q=MPESB+OR+MPPSC+OR+"MP+Police"+vacancy+OR+recruitment+2026&hl=en-IN&gl=IN&ceid=IN:en'
  },
  {
    scope: 'india',
    dept: 'All India (SSC / Railway / Bank)',
    url: 'https://news.google.com/rss/search?q=SSC+OR+"Railway+RRB"+OR+IBPS+OR+"India+Post"+recruitment+OR+vacancy+2026&hl=en-IN&gl=IN&ceid=IN:en'
  }
];

function extractTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'));
  return match ? match[1].trim() : '';
}

function detectType(title) {
  const t = title.toLowerCase();
  if (t.includes('admit card') || t.includes('hall ticket')) return 'admit';
  if (t.includes('result') || t.includes('merit') || t.includes('answer key')) return 'result';
  return 'job';
}

function formatDate(dateObj) {
  return dateObj.toISOString().split('T')[0];
}

async function run() {
  const vacancies = [];
  const today = new Date();
  const defaultExpiry = new Date();
  defaultExpiry.setDate(today.getDate() + 20);

  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url);
      if (!res.ok) continue;
      const xml = await res.text();
      const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];

      for (const itemXml of items.slice(0, 6)) {
        const rawTitle = extractTag(itemXml, 'title').replace(/ - [^-]+$/, '').trim();
        const link = extractTag(itemXml, 'link');
        const pubDateRaw = extractTag(itemXml, 'pubDate');
        const pubDate = pubDateRaw ? new Date(pubDateRaw) : today;

        if (!rawTitle || !link) continue;

        vacancies.push({
          id: `vac_${feed.scope}_${Buffer.from(rawTitle).toString('base64').slice(0, 10)}`,
          title: rawTitle,
          department: feed.dept,
          scope: feed.scope,
          type: detectType(rawTitle),
          startDate: isNaN(pubDate.getTime()) ? formatDate(today) : formatDate(pubDate),
          expiryDate: formatDate(defaultExpiry),
          feeGen: 'नोटिफिकेशन देखें',
          feeReserve: 'नोटिफिकेशन देखें',
          ageLimit: '18 से 40 वर्ष (नियमानुसार)',
          totalPosts: 'विभिन्न पद',
          eligibility: '10वीं / 12वीं / स्नातक (ऑफिशियल नोटिफिकेशन देखें)',
          selectionProcess: 'ऑनलाइन परीक्षा / मेरिट',
          officialUrl: link
        });
      }
    } catch (err) {
      console.error(`Feed error (${feed.scope}):`, err.message);
    }
  }

  if (vacancies.length > 0) {
    fs.writeFileSync('vacancies.json', JSON.stringify(vacancies, null, 2), 'utf8');
    console.log(`Updated ${vacancies.length} vacancies successfully (100% Free RSS).`);
  } else {
    console.log('No new vacancies found; keeping old vacancies.json');
  }
}

run();
