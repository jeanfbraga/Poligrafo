import fs from 'fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync('scripts/utils/aracaju_portal_contratos.html', 'utf-8');
const { document } = new JSDOM(html).window;

console.log('Title:', document.title);
console.log('Inputs / Selects / Form actions:');
document.querySelectorAll('input, select, form').forEach((el) => {
	const id = el.getAttribute('id') || el.getAttribute('name') || '';
	const type = el.getAttribute('type') || el.tagName;
	console.log(type, id);
});
