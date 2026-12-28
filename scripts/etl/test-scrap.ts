import { JSDOM } from 'jsdom';


async function test() {
    console.log("Fetching HTML...");
    const html = await fetch("https://www.camara.leg.br/deputados/220593/pessoal-gabinete?ano=2024").then(res => res.text());
    const { document } = new JSDOM(html).window;
    
    console.log("Parsing table...");
    const servidores = [];
    document.querySelectorAll('.tabela-padrao tbody tr').forEach((el) => {
        const [nome, cargo, periodo] = [...el.querySelectorAll('td')].map((td) => (td.textContent ?? '').trim());
        if (nome) {
            servidores.push({ nome, cargo, periodo });
        }
    });

    console.log("Result:", servidores.slice(0, 5));
}

test();
