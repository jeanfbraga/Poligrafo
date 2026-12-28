import { JSDOM } from 'jsdom';

async function run() {
  const url = `https://www.camara.leg.br/deputados/209787/pessoal-gabinete?ano=2024`;
  const res = await fetch(url, {
      headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
  });
  const html = await res.text();
  const { document } = new JSDOM(html).window;
  [...document.querySelectorAll('.table tbody tr')].slice(0, 5).forEach((el, i) => {
    const tds = [...el.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim());
    console.log(i, tds.slice(0, 4).join(' | '));
  });
}
run();
