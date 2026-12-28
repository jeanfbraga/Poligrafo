import fs from 'fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync('scripts/utils/aracaju_contratos_pref.html', 'utf-8');
const { document } = new JSDOM(html).window;

console.log('Title:', document.title);
console.log('Iframes/Links:');
document.querySelectorAll('iframe, a').forEach((el) => {
	const src = el.getAttribute('src') || el.getAttribute('href') || '';
	const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
	if (src.includes('contrato') || src.includes('licitacao') || src.includes('aracaju') || src.includes('se.gov')) {
		console.log(el.tagName, src, text.substring(0, 80));
	}
});
