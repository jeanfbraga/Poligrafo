# Contribuindo para o Polígrafo

Obrigado por se interessar em contribuir para o Polígrafo! Como um projeto de código aberto voltado para a transparência pública, toda ajuda é bem-vinda, seja corrigindo bugs, adicionando fontes de dados (OSINT) ou melhorando a interface e os prompts de Inteligência Artificial.

## Pré-requisitos

- **Node.js ≥ 24** (há um `.nvmrc` com a versão 24 para quem usa `nvm`).
- **Supabase** — plano gratuito funciona. Veja a tabela de variáveis de ambiente no [README](README.md).
- **`curl`, `tar` e `unzip`** no shell (já presentes no Windows 10+, Linux e macOS).

## Como começar

1. **Faça um Fork** do repositório.
2. Crie uma branch para a sua modificação (`git checkout -b feature/minha-feature`).
3. Instale as dependências com `npm install`.
4. Copie `.env.example` para `.env.local` e configure as suas chaves de API necessárias para rodar o projeto localmente (ex: Supabase, Groq, OpenRouter, DataJud, CGU).
5. Configure o banco — execute o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) no SQL Editor do seu projeto Supabase (um único projeto gratuito é suficiente para começar) e defina `PERFIL_NO_BANCO_PRINCIPAL=1` no `.env.local`. Rode `npm run doctor` para conferir o ambiente.
6. Inicie o ambiente de desenvolvimento (`npm run dev`).

## Arquitetura e Diretrizes de Código

Abaixo estão os pontos mais relevantes para contribuidores:

### 1. Motor de Inteligência Artificial (gateway)
A IA opera com **custo $0,00**: só planos gratuitos, uma conta por provedor. Todas as chamadas passam por `src/services/ai/gateway`:

| Arquivo | O que guarda |
| :--- | :--- |
| `src/services/ai/ai-models-config.ts` | Listas de modelos da Groq, do Gemini e do OpenRouter |
| `gateway/registro.ts` | Provedores, chaves, ordem do rodízio e modelos dos demais provedores |
| `gateway/transportes.ts` | Formato do pedido e da resposta de cada API |
| `gateway/falhas.ts` e `gateway/saude.ts` | Tipo de erro e tempo de pausa de cada modelo |
| `src/services/ai/prompt-builder.ts` | Prompts |

*   **Trocar um modelo:** edite a lista, rode `npm run ia:verificar-modelos` e depois `npm run test:all`.
*   **Tamanho da resposta:** os lotes informam quantos itens esperam, e o gateway calcula `max_tokens` para quem corta sem aviso (Groq). Resposta cortada é recusada, nunca aproveitada pela metade.
*   **Limites gratuitos são baixos:** prefira prompts curtos e lotes de até 20 itens. Os números medidos estão no [README](README.md#2-chaves-de-api).
*   **Sem nenhuma IA**, vale a heurística local (`src/services/ai/heuristics-engine.ts`).

> **Importante:** ao mudar um prompt, teste em mais de um provedor: cada modelo reage de um jeito ao pedido de JSON estrito. O texto da IA descreve fatos e não afirma crime, desvio ou fraude.

### 2. Arquitetura de Dados: Modelo Canônico Unificado vs Tabelas Específicas
Para garantir escalabilidade nacional (5.570 municípios e 27 estados) sem explodir o número de tabelas no PostgreSQL, o Polígrafo adota um **Modelo Relacional Canônico Unificado**:

```
┌─────────────────┐       ┌─────────────────┐       ┌──────────────────────┐
│    politicos    │──────<│    mandatos     │>──────│   orgaos_publicos    │
└─────────────────┘       └─────────────────┘       └──────────────────────┘
         │                         │                            │
         │                         ▼                            │
         │                ┌─────────────────┐                   │
         └───────────────>│despesas_publicas│<──────────────────┘
                          └─────────────────┘
```

1. **`politicos`**: Cadastro unificado de agentes públicos (`cpf`, `nome_civil`, `nome_urna`, `foto_url`, `biografia`).
2. **`orgaos_publicos`**: Cadastro de órgãos dos 3 poderes e esferas (`esfera`, `poder`, `uf`, `municipio`, `sigla`, `cnpj`).
3. **`mandatos`**: Vínculo histórico e atual de mandato entre político e órgão (`cargo`, `partido`, `ano_inicio`, `ano_fim`, `situacao`).
4. **`despesas_publicas`**: Registro canônico unificado para qualquer despesa (CEAP federal, cotas de câmaras municipais, diárias, contratos).

> **💡 Regra de Ouro da Escalabilidade:** Nunca crie uma nova tabela por cidade (`salvador_despesas`, `recife_despesas`). Novos dados municipais e estaduais devem alimentar preferencialmente as tabelas unificadas `despesas_publicas` e `politicos`, usando `orgao_id` e `mandato_id` para segmentação.

---

### 3. Guia Passo a Passo: Como Conectar um Novo Município ou Estado
Para adicionar suporte a uma nova capital, câmara municipal ou assembleia legislativa (ex: Salvador, Recife, ALESP), siga este roteiro de 5 passos:

#### Passo 1 — Criar o Extrator / Scraper Nativo
Crie o arquivo em `src/app/api/investigar/estados/[uf]/[municipio].ts` (ou `tce.ts`):
* Implemente `buscarMunicipal[UF](nomeBuscado)`: Resolve o candidato via TSE (`buscarCpfNoTSE`) para vereador (cargo 13) e prefeito (cargo 11).
* Implemente `buscarDespesas[Municipio](identificador, nomeParaBusca, ...)`: Segue a estratégia híbrida:
  1. Consulta `despesas_publicas` ou tabela de cache no Supabase (`supabaseAdmin`).
  2. Faz fallback live para as APIs municipais ou do Tribunal de Contas estadual (TCE) usando `fetchWithTimeout`.
  3. Formata os registros no formato canônico `{ tipoDespesa, fornecedor, cnpjFornecedor, valorLiquido, dataDocumento, descricao, urlDocumento }`.

#### Passo 2 — Conectar ao Roteador Municipal Mestre
No arquivo `src/app/api/investigar/municipios/router.ts`:
* Importe seu extrator de despesas e adicione a UF em `ROTEADORES_DESPESA` (usado por `buscarDespesasMunicipalMestre`).
* Quem é o prefeito ou vereador vem da base de eleitos (`tse_eleitos`, ver `src/services/core/busca-candidatos.ts`); não há mais varredura de municípios nem consulta ao TSE ao vivo.

#### Passo 3 — Cadastrar Parlamentares no Autocomplete da SearchBar
Adicione os vereadores ou prefeitos em `src/services/integrations/data/municipais-index.json`:
```json
{
  "id": "nome-politico-municipio",
  "nome": "Nome do Político",
  "casa": "CAMARA_MUNICIPAL",
  "cargo": "Vereador",
  "uf": "BA",
  "municipio": "salvador",
  "partido": "PSB",
  "orgao": "CMS"
}
```
Isso faz o político aparecer instantaneamente no autocomplete da busca com badge de identificação (ex: `[CMS - Salvador / BA]`).

#### Passo 4 — Criar o Script de ETL e Automação (Opcional)
Se a câmara ou prefeitura disponibilizar dados abertos para download em lote:
* Crie `scripts/etl/[municipio]-sync.ts` para baixar os dados e executar `upsert` no Supabase via `service_role`.
* Crie `.github/workflows/[municipio]-sync.yml` configurando a execução agendada (ex: dias úteis).

#### Passo 5 — Escrever Testes Automatizados (Vitest)
Crie os testes cobrindo:
* Resolução de candidatos e busca com cache hit/miss em `__tests__/estados/[uf].test.ts`.
* Roteamento geográfico em `__tests__/unit/municipio-router-[uf].test.ts`.
* Funções do ETL em `__tests__/unit/[municipio]-sync.test.ts`.

---

### 4. Adicionando Novos Scrapers Federais e Judiciais
* Scrapers de âmbito federal ou judicial geral (como CNJ/DataJud e CGU) devem ficar em `src/app/api/investigar/scrapers/`.
* Clients de APIs de dados externos devem ficar em `src/services/integrations/[fonte]/client.ts`.
* Todo novo *fetch* externo DEVE usar `buscarJson`/`buscarFonte` (`src/lib/fonte-http`: prazo, novas tentativas, memória e aviso na tela) ou, no código antigo, `fetchWithTimeout` (`src/app/api/investigar/tse.ts`), para evitar travar as requisições *serverless* da Vercel.
* Respeite os rate limiters de `src/services/core/rate-limiter.ts`.
* Mantenha a segurança e higienize os dados contra injeção maliciosa e prompt injection.
* **Leia o `robots.txt` e os termos do site antes de escrever o scraper.** Site que proíbe robôs não entra: `__tests__/unit/fontes-sem-robos.test.ts` barra os que já conhecemos. Prefira API ou arquivo de dados abertos.
* **Teste com a resposta real, não com HTML ou JSON inventado.** Já houve integrações com testes verdes que nunca acharam nada: a página era outra, ou a API recusava o parâmetro. Copie uma resposta de verdade (sem dados pessoais) para o teste.
* **Confira de quem é o CNPJ.** No campo do fornecedor tem de estar quem recebeu, não o órgão que pagou. A base de Aracaju saiu porque repetia o CNPJ da prefeitura em todos os contratos: antes de publicar uma carga, conte quantos documentos diferentes ela traz.
* **Nome parecido não é prova.** Ligue a pessoa a um fato só com CPF, CNPJ ou outro identificador oficial. Sem isso, o item não entra ou aparece como não confirmado, para não acusar um homônimo.
* **Leitura de HTML:** nas cargas, use `jsdom`, que já é dependência do projeto (o `cheerio` foi removido por falhas de segurança sem correção).

### 5. Padrão Cache-First (Supabase como Insumos)
Ao criar novas integrações que alimentam a investigação, siga o padrão **cache-first** já extensamente implementado:
1. **Cache-first**: consulta o Supabase primeiro (query indexada, sub-50ms). Ex: `despesas_publicas`, `ceap_despesas_cache`, `emendas_pix`.
2. **Fallback live**: se cache vazio ou stale, consulta a API original (TransfereGov, Dados Abertos, etc).
3. **Write-back**: grava o resultado no cache para próximas buscas via ETLs em background.
4. **Bypass de 24h**: O resultado completo de uma investigação (o grafo inteiro) fica armazenado na tabela `pesquisas`. Buscas pelo mesmo político dentro de 24h retornarão o grafo inteiro do banco instantaneamente, pulando até mesmo os *fallback lives* e requisições à IA, protegendo a cota das APIs externas.
5. **Transparência**: emita evento SSE indicando a fonte (`[CACHE]` vs API) para visualização no frontend.

### 6. Integração com Banco de Dados (Supabase) e ETLs
* **Acesso Seguro:** Operações críticas (gravação de alertas, sincronização massiva) devem ser feitas usando a `SUPABASE_SERVICE_ROLE_KEY` exclusivamente do lado do servidor.
* **Schema Único e Completo:** O arquivo [`supabase/schema.sql`](supabase/schema.sql) é 100% auto-contido e idempotente, provisionando todas as tabelas (canônicas, investigação, OSINT e perfis parlamentares) em um único projeto Supabase. **Criou ou mudou tabela? Atualize o `schema.sql` no mesmo PR**, além da migração em `scripts/sql/`: `__tests__/unit/schema-publico.test.ts` reprova tabela usada no código e ausente dali.
* **Ambiente Open Source (1 Banco) vs Produção (2 Bancos):**
  * Para desenvolvimento e instâncias open source, **1 único banco Supabase gratuito** é suficiente.
  * Em produção, o projeto separa o Banco Principal do Banco de Perfis para contornar limites de storage (500MB do free tier), com fallback automático em `src/lib/supabase-perfil.ts` (só fora da Vercel). Detalhes em [Um banco ou dois](README.md#um-banco-ou-dois).
* **Scripts de ETL (Sincronização em Lote):**
  O projeto possui *pipelines* para baixar bases governamentais gigantes e popular o banco de dados. Eles ficam na pasta `scripts/etl/` (ex: `tse-eleitos-sync.ts`, `anac-sync.ts`, `alesp-despesas-sync.ts`, `cpgf-sync.ts`).
  * **Como testar/rodar os ETLs localmente:**
    1. Certifique-se de que o seu `.env.local` possui as variáveis `NEXT_PUBLIC_SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`.
    2. Execute o script via *tsx*:
       `npx tsx scripts/etl/anac-sync.ts`
    3. **Atenção à Memória:** Nossos ETLs utilizam bibliotecas como `csv-parse` e `fs.createReadStream` para não estourar a memória (arquivos >100MB). Utilize `streams` e processe o envio para o Supabase em lotes (*batches*) de 50 a 500 registros com `upsert`.
  * **Cross-platform:** Para download de arquivos, use detecção de plataforma (`process.platform === 'win32'` → `curl.exe`, senão → `curl`) para garantir compatibilidade com os runners Ubuntu do GitHub Actions.
  * **Câmara (perfil/produção/detalhes):** Reutilize `scripts/etl/camara-http.ts`. O cliente limita a leitura do JSON, usa `curl` como fallback e retorna `null` apenas para HTTP 404. Falhas de rede não podem virar coleções vazias salvas no cache. Falhas de leitura/gravação devem resultar em código de saída não zero.
  * **CEAP:** Valide o CSV completo antes da exclusão, preserve `vlrLiquido` e restrinja a substituição a `casa = CAMARA`. Não atualize views após carga parcial. As gravações em lote não são transacionais; evite reexecuções concorrentes. Teste downloads, validação e erros com mocks, sem mutar o Supabase de produção.
  * **Índice do CEAP:** Instalações existentes devem aplicar `scripts/sql/migracao_indice_ceap_sync.sql` no banco principal. O índice `(ano, casa, id)`, também no schema completo, atende à seleção ordenada e à exclusão dos lotes. Ao investigar lentidão, confira o plano real com `EXPLAIN`.

### 7. Componentes, UI e Design System
*   Siga as convenções modernas do App Router do Next.js.
*   O Polígrafo usa um design focado em "Terminal/Hacker OSINT" (fundo escuro forçado `#000000`, verde neon `green-500`, bordas retas `rounded-none`, fonte mono `font-mono`).
*   **Tipografia do Design System:**
    *   O tamanho mínimo de fonte é **10px** (`text-[10px]`), permitido **apenas** acompanhado de `uppercase font-bold tracking-wider`.
    *   Textos regulares, mistos ou descritivos devem ter no mínimo **12px** (`text-xs`).
    *   Nunca utilize classes manuais `< 10px` (ex.: `text-[8px]` ou `text-[9px]`).
*   Componentes base em `src/components/ui/` seguem shadcn/ui — gere novos nesse padrão.

### 8. Complexidade Ciclomática e Clean Code
*   O ESLint impõe a regra estrita `complexity: ["error", 10]`.
*   Mantenha funções curtas, modulares e com responsabilidade única. Extraia sub-rotinas e helpers sempre que a lógica crescer.

### 9. GitHub Actions e Automações
As cargas, a verificação de fontes, a verificação dos modelos de IA e a CI ficam em `.github/workflows` e usam Node 24. Ao criar novos workflows:
* **Carga que não leu nada termina com erro**, nunca como sucesso. A exceção é o site que recusa os servidores do GitHub ao acaso: aí use um prazo de tolerância. Exemplo: a cota da Câmara do Rio (`etl-cotas-cmrj.yml`) tenta em dois servidores e, se os dois forem recusados, só falha depois de 10 dias sem leitura completa (`TOLERANCIA_RECUSA_DIAS`). Antes disso, registra um aviso na execução.
*   Use `actions/setup-node@v4` com `node-version: '24'` e **`cache: 'npm'`**.
*   **Sempre** utilize `npm ci` ao invés de `npm install` para garantir execuções consistentes e aderentes ao `package-lock.json`.
*   Nunca commite secrets — use `gh secret set` e referencie via `${{ secrets.NOME }}`.
*   Teste localmente com `npx tsx` antes de configurar o cron.
*   Os workflows `camara-perfil-sync.yml` e `ceap-sync.yml` usam `concurrency` sem cancelar cargas em andamento. A etapa de detalhes das proposições recebe as mesmas variáveis opcionais `NEXT_PUBLIC_SUPABASE_PERFIL_URL` e `SUPABASE_PERFIL_SERVICE_ROLE_KEY` das etapas de perfil e produção.
*   Perfil/produção reutilizam `.github/actions/camara-perfil-sync/action.yml`. O preflight `scripts/etl/camara-preflight.mjs` não acessa o banco e só permite outro runner para erros de transporte anteriores à carga. São no máximo dois runners sequenciais; a segunda falha permanece fatal. Não amplie `continue-on-error` para os ETLs.
*   `proposicoes-detalhes-sync.ts` executa cinco proposições em paralelo e mantém as três consultas de cada proposição em sequência. Preserve esse limite para evitar que a carga inicial volte a ultrapassar os 60 minutos do job.

### 10. Arquivos Temporários e Sandbox
Se precisar fazer testes locais, salvar resultados brutos de APIs ou analisar *payloads* em arquivos soltos (`.json`, `.csv`, etc.), **utilize a pasta `.sandbox/` na raiz do projeto**. Ela já está no `.gitignore` para evitar poluição do repositório e *commits* indesejados de dados de teste.

## Testes e Gate de Qualidade

Antes de abrir um PR, **todos os checks devem estar verdes**:

```bash
npm run lint              # ESLint
npx tsc --noEmit          # Checagem de tipos
npm run test              # Vitest (testes unitários em __tests__/unit/)
```

Ou rode tudo de uma vez:

```bash
npm run test:all          # lint + tsc --noEmit + vitest
```

Se estiver adicionando uma funcionalidade crítica, alterando lógicas financeiras ou inserindo um novo motor OSINT, **adicione ou atualize os testes** no diretório `__tests__/unit/`. Para testes que dependem de rede ou do dev server rodando, use `__tests__/integration/`.

## Idioma

O projeto é 100% em **português (pt-BR)** — comentários, documentação, commits, nomes de testes e mensagens da IA. Siga o estilo de commit convencional: `feat: adiciona nova fonte de dados XYZ`.

## Enviando as alterações

1. Faça o commit das suas modificações (`git commit -m "feat: adiciona nova fonte de dados XYZ"`).
2. Dê push para a sua branch (`git push origin feature/minha-feature`).
3. Abra um **Pull Request (PR)**.
4. Descreva claramente o que foi alterado e como os testes foram feitos.
5. Se a mudança afeta instalação, variável de ambiente, comando, banco ou fonte de dados, atualize o `README.md`, este guia e o `.env.example` no mesmo PR.

Se tiver dúvidas, precisar de ajuda ou quiser discutir uma funcionalidade grande antes de começar, sinta-se livre para usar o nosso [Fórum (Discussions)](https://github.com/jeanfbraga/Poligrafo/discussions). Para relatar bugs documentados ou sugerir alterações específicas, abra uma [Issue](https://github.com/jeanfbraga/Poligrafo/issues/new/choose).
