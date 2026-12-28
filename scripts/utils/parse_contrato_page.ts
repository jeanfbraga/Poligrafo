import fs from 'fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync('scripts/utils/aracaju_contrato_page.html', 'utf-8');
const { document } = new JSDOM(html).window;

console.log('Title:', document.title);
console.log('Forms/Inputs/Links:');
document.querySelectorAll('form, a, table').forEach((el) => {
	const href = el.getAttribute('href') || el.getAttribute('action') || '';
	const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
	if (href || text) {
		console.log(el.tagName, href, text.substring(0, 100));
	}
});
