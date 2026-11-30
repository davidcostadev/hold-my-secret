# 005 — Link de uso único (Upstash)

Status: implementado (2026-11-30). As perguntas em aberto usam os valores padrão até o grilling.

## Contexto

Hoje o Hold my secret só gera um texto cifrado. Quem envia precisa mandar esse texto e a senha para o destinatário, e os dois ficam guardados no histórico do chat ou do e-mail para sempre.

O objetivo é gerar um **link que abre uma única vez**, como o Bitwarden Send:

```
https://secret.davidcosta.dev/s/Xk3f9QpL2mR7vT1wZ8yB4c#AGE-SECRET-KEY-1QYQSZQGPQYQSZQGP...
                                └── id (vai ao servidor) ┘ └── chave (nunca sai do navegador) ┘
```

- O navegador cifra localmente e manda **só o texto cifrado** para o servidor.
- A chave vai no fragmento (`#...`), e **o navegador não envia o fragmento ao servidor**.
- Na primeira abertura, o servidor entrega o texto cifrado e o apaga na mesma operação.
- Se ninguém abrir, o registro expira sozinho (TTL).

Modelo de confiança (vai no "How it works"): o armazenamento não precisa ser confiável, porque só vê texto cifrado. Quem serve a página continua precisando ser confiável, como já acontece hoje: um JS alterado poderia ler o fragmento. A verificação do build (CI + attestation + SRI) fica para a spec 006.

## Decisões

| #   | Decisão                                                                                                                                                             | Por quê                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Texto cifrado guardado no **Upstash Redis**, acessado por **Netlify Functions**. A conta continua no **Free Legacy**.                                               | O Netlify Database exige o plano por créditos, uma migração sem volta. No Free (300 créditos), cada deploy de produção custa 15 créditos e, quando o saldo acaba, todos os sites da conta saem do ar. O Free Legacy inclui 125 mil invocações de função por site/mês. |
| D2  | Leitura e remoção numa **operação atômica**: `GETDEL`.                                                                                                              | Dois cliques simultâneos não podem receber o segredo. Netlify Blobs e Cloudflare KV têm consistência eventual e não servem.                                                                                                                                           |
| D3  | Cifra com **age X25519**: uma identidade nova por link (`generateX25519Identity`). A identidade `AGE-SECRET-KEY-1...` vai no fragmento.                             | Reaproveita a biblioteca e o formato que o app já usa (spec 001). A chave tem 256 bits de entropia, então não precisa de scrypt para o link.                                                                                                                          |
| D4  | **Senha opcional** como segunda camada: o segredo é cifrado com a senha mestra (age + scrypt, como hoje) e o resultado é cifrado de novo para a identidade do link. | Se o link vazar (log de chat, e-mail encaminhado), quem não tem a senha não lê. A senha vai por outro canal. O age não aceita scrypt junto com outros destinatários, por isso são duas camadas.                                                                       |
| D5  | Por dentro da camada externa vai um envelope JSON `{"v":1,"protected":bool,"data":"..."}`.                                                                          | O destinatário sabe se precisa pedir a senha. O servidor não sabe, porque o envelope está cifrado.                                                                                                                                                                    |
| D6  | O `id` é gerado **pelo servidor**: 128 bits aleatórios em base64url (22 caracteres). Ele é independente da chave.                                                   | O id não revela nada da chave. 128 bits tornam impossível adivinhar ids.                                                                                                                                                                                              |
| D7  | Prazo de expiração (TTL) escolhido por quem envia: **1 hora, 1 dia (padrão) ou 7 dias**. O servidor só aceita esses três valores.                                   | Um link esquecido não fica guardado para sempre. O limite é imposto pelo servidor, não pelo cliente.                                                                                                                                                                  |
| D8  | A página do destinatário **não busca nada ao carregar**. O segredo só é consumido quando a pessoa clica em **"Reveal secret"** (`POST`).                            | Slack, Telegram, WhatsApp e scanners de e-mail abrem links (`GET`) para gerar preview. Se o carregamento consumisse o segredo, um bot o "leria" antes do destinatário.                                                                                                |
| D9  | Link usado, expirado ou inexistente retornam a **mesma resposta** (`404`). A página mostra: "This link was already opened or has expired."                          | Não revela se um id existiu. O destinatário legítimo que vê essa mensagem sabe que alguém abriu antes dele.                                                                                                                                                           |
| D10 | Ao carregar, a página lê o fragmento, guarda a chave em memória e o remove da URL (`history.replaceState`).                                                         | A chave não fica visível na barra de endereço, no histórico nem num compartilhamento de tela. Se a pessoa recarregar antes de revelar, abre o link original de novo (o segredo ainda não foi consumido).                                                              |
| D11 | CSP passa de `connect-src 'none'` para `connect-src 'self'`.                                                                                                        | Necessário para chamar `/api/send`. O "How it works" passa a dizer de forma honesta que a página fala com o servidor, e só para isso.                                                                                                                                 |
| D12 | A API exige `Content-Type: application/json` e não envia cabeçalhos CORS.                                                                                           | Força o preflight: outro site não consegue criar nem consumir links a partir do navegador de alguém.                                                                                                                                                                  |
| D13 | **Rate limit** por IP com `@upstash/ratelimit`. A chave é `SHA-256(ip + RATE_LIMIT_SALT)`, nunca o IP puro.                                                         | Evita abuso do armazenamento sem guardar IPs.                                                                                                                                                                                                                         |
| D14 | As functions **nunca registram em log** corpo, id ou IP. As respostas levam `Cache-Control: no-store`.                                                              | Nada do segredo nem de quem o acessou fica em log ou cache.                                                                                                                                                                                                           |
| D15 | Limite de **32 KB de texto** no cliente e de **64 KB de corpo** no servidor.                                                                                        | É para textos, não arquivos. Impede usar o Redis como depósito de arquivos.                                                                                                                                                                                           |

## Requisitos

### R1 — Upstash (configuração, feita pelo David)

- R1.1 Criar um banco Redis **dedicado** no Upstash, na região mais próxima das functions do Netlify (conferir onde elas rodam, provavelmente `us-east-1`).
- R1.2 Eviction **desligada**. O Redis nunca pode descartar segredos válidos quando estiver cheio.
- R1.3 Variáveis de ambiente no Netlify (escopo Functions): `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_SALT` (32 bytes aleatórios).
- R1.4 Para desenvolvimento local, preencher o contexto **Local development** das variáveis no Netlify e rodar `npx netlify link` uma vez: o `netlify dev` busca as variáveis de lá, sem `.env`. (`.env` e `.netlify` ficam no `.gitignore` por garantia.)
- R1.5 O token nunca vai para o frontend nem para o repositório.

### R2 — Cripto (`src/crypto.js` + worker)

- R2.1 `sealLink(secret, password?)`:
  1. Se houver senha: `data = base64(encryptAge(secret, password))` e `protected = true`. Senão: `data = secret` e `protected = false`.
  2. `identity = await generateX25519Identity()` e `recipient = await identityToRecipient(identity)`.
  3. `ct = age.encrypt(JSON.stringify({ v: 1, protected, data }))` para o `recipient`.
  4. Retorna `{ ct: base64(ct), identity }`.
- R2.2 `openLink(ct, identity)`: decifra com `addIdentity(identity)`, valida o envelope (`v === 1`) e retorna `{ protected, data }`. Se falhar, lança `ERR_LINK_BROKEN` ("This link is incomplete or corrupted.").
- R2.3 Se `protected`, a página pede a senha e usa o `decrypt()` que já existe (spec 001) sobre `data`.
- R2.4 Novas operações no `crypto.worker.js`: `sealLink` e `openLink`.
- R2.5 Conferir se `generateX25519Identity` funciona em Chrome, Firefox e Safari, ou seja, se a biblioteca tem fallback quando o WebCrypto não suporta X25519.

### R3 — API (`netlify/functions/`)

Netlify Functions v2, com a rota definida em `export const config = { path }`, e `@upstash/redis` como dependência.

- R3.1 `POST /api/send`, com corpo `{ ct: string, ttl: 3600 | 86400 | 604800 }`:
  - Valida o método, o `Content-Type`, o tamanho (≤ 64 KB), se `ct` é base64 e se o `ttl` está na lista.
  - Rate limit: 20 criações por hora por IP (`x-nf-client-connection-ip`).
  - `id = randomBytes(16).toString('base64url')`.
  - `SET s:<id> <ct> EX <ttl> NX`. Se o id já existir (improvável), gera outro.
  - Responde `201 { id }`.
- R3.2 `POST /api/send/:id/open`:
  - Valida o formato do id (`^[A-Za-z0-9_-]{22}$`) e o `Content-Type`.
  - Rate limit: 60 aberturas por hora por IP.
  - `ct = GETDEL s:<id>`. Responde `200 { ct }`, ou `404 { error: "gone" }`.
- R3.3 Erros: `400` (entrada inválida), `405` (método), `413` (tamanho), `415` (content-type), `429` (rate limit). Nenhuma mensagem ecoa a entrada.
- R3.4 Todas as respostas levam `Cache-Control: no-store` e nenhum cabeçalho CORS.
- R3.5 Nenhum `console.log` com dados da requisição.

### R4 — Criar o link (`src/send.html` + `src/send.js`, rota `/send`)

- R4.1 **Página própria**, separada de Encrypt/Decrypt. As duas páginas têm uma navegação no topo ("Encrypt / Decrypt" e "One-time link").
- R4.2 Campos: **Secret** (com o véu da spec 004, R1), **Expires in** (1 hour / 1 day / 7 days, padrão 1 day) e **Password (optional)** com o botão See e o medidor da spec 002.
- R4.3 A senha é opcional. Se preenchida, precisa ter pelo menos 12 caracteres (spec 002).
- R4.4 Fluxo: `sealLink` no worker, depois `POST /api/send`, depois mostrar o link `${origin}/s/${id}#${identity}`.
- R4.5 O link aparece num campo próprio, mascarado como o resultado do Decrypt (spec 004, R2): segurar o olho revela, clicar copia, com toast. Abaixo, o aviso **"Anyone with this link can open it once. Expires in 1 day."** e, com senha, **"Send the password through a different channel."**
- R4.6 Depois de criar o link, o campo Secret é esvaziado: o segredo agora vive no link.
- R4.7 Erros aparecem em `#secret-error`: "Couldn't create the link. Try again.", "Too many links, try again later." (`429`) e "Too long for a link (max 32 KB)." (`413` ou validação local).
- R4.8 Clear all e auto-clear (spec 004, R5) também valem nesta página.

### R5 — Abrir o link (`src/s.html` + `src/receive.js`)

- R5.1 Página própria. O Parcel passa a ter três entradas (`"source": ["src/index.html", "src/send.html", "src/s.html"]`). Em `dist/_redirects`: `/send  /send.html  200` e `/s/*  /s.html  200`.
- R5.1.1 Com mais de uma entrada, o Parcel resolve o nome do arquivo do worker por um manifesto registrado só no fim de cada bundle. Por isso o worker é criado **no primeiro uso** (`createWorkerClient` em `src/ui.js`), e a página do destinatário adia o início com `queueMicrotask`. Criar o worker durante o carregamento gera a URL `./<id do bundle>`, que dá 404.
- R5.2 Ao carregar: lê `location.hash`, guarda em memória e faz `history.replaceState(null, '', location.pathname)` (D10). Sem fragmento: "This link is incomplete. Ask the sender for the full link."
- R5.3 Tela inicial: "Someone sent you a secret. It can be opened **only once**." e o botão **"Reveal secret"**. Nenhuma requisição antes do clique.
- R5.4 No clique: `POST /api/send/:id/open`, depois `openLink`.
  - Se `protected`, mostra o campo de senha e "Decrypt", usando o `decrypt()` da spec 001. Senha errada pode ser tentada de novo, porque o texto cifrado já está em memória.
  - Senão, mostra o segredo.
- R5.5 `404`: "This link was already opened or has expired. If you didn't open it, someone else may have." Neste caso não oferece tentar de novo.
- R5.6 O segredo é exibido com os componentes da spec 004: máscara, segurar o olho para revelar, clicar para copiar, toast e auto-clear.
- R5.7 Aviso fixo: **"This secret is gone from the server. Copy it now; reloading this page won't bring it back."**
- R5.8 A mesma CSP e os mesmos cabeçalhos do `index.html`.

### R6 — Cabeçalhos e transparência

- R6.1 `dist/_headers`: `connect-src 'self'`. Todo o resto continua igual.
- R6.2 Na seção "How it works", acrescentar:
  - o que vai para o servidor (só o texto cifrado e o prazo) e o que não vai (a chave, que fica no `#`);
  - que o registro é apagado na primeira abertura ou ao expirar, e que backups do provedor podem guardar a cópia cifrada por um tempo;
  - que quem serve a página precisa ser confiável e por quê, além da senha opcional como segundo fator.

### R7 — Desenvolvimento local

- R7.1 `netlify.toml`: seção `[dev]` com `command = "pnpm start"` e `targetPort = 1234`, para que o `netlify dev` sirva o Parcel e as functions na mesma origem.
- R7.2 `[functions]` com `node_bundler = "esbuild"`.

### R8 — Testes

- R8.1 Adicionar `vitest`.
- R8.2 Cripto: `sealLink` + `openLink` com e sem senha. Uma identidade errada falha, e um envelope adulterado falha.
- R8.3 API, com um Redis falso em memória:
  - criar e abrir retorna o `ct`; a segunda abertura retorna `404`;
  - TTL fora da lista, corpo grande demais, `Content-Type` errado e id inválido retornam o erro esperado.
- R8.4 Concorrência: duas aberturas simultâneas contra o Upstash de desenvolvimento devem dar exatamente um `200` e um `404`.

## Fases de implementação

1. **Upstash** (R1). Bloqueia as fases 3 e 4 em produção. Localmente dá pra começar com o Redis falso.
2. **Cripto** (R2 + R8.2).
3. **API** (R3 + R7 + R8.3).
4. **Página de criação** `/send` (R4).
5. **Página do destinatário** (R5).
6. **CSP, redirects e "How it works"** (R6).
7. **QA manual** (critérios de aceite) num deploy preview, que é grátis no Free Legacy. Depois, produção.

## Fora do escopo

- Verificação do build: CI, attestation, SRI e worker no bundle. Fica para a **spec 006**.
- Arquivos e anexos.
- Links que abrem mais de uma vez.
- Quem envia apagar o link antes da abertura (ver Q2).

## Perguntas em aberto (para o grilling)

Implementado com os valores entre parênteses.

- Q1 Prazo padrão de 1 dia e máximo de 7 dias estão bons? (sim)
- Q2 Oferecer um "delete token" para quem envia apagar o link antes de ser aberto, como no Bitwarden Send? (não, por enquanto)
- Q3 Mostrar a quem envia se o link já foi aberto? Isso exigiria guardar um metadado depois da leitura, o que contraria D14. (não)
- Q4 O link fica mascarado na tela de criação (R4.5), ou isso atrapalha demais? (mascarado)
- Q5 Os limites de rate limit (20 criações e 60 aberturas por hora por IP) estão bons? (sim)

## Critérios de aceite

- [ ] Criar um link sem senha, abrir numa aba anônima e clicar em "Reveal secret": o segredo aparece.
- [ ] Abrir o mesmo link de novo: "This link was already opened or has expired."
- [ ] Colar o link no Slack/Telegram e depois abrir: o segredo ainda está disponível, porque o preview não o consumiu.
- [ ] No DevTools (Network): o `POST /api/send` não contém o segredo em claro nem o fragmento. Nenhuma requisição sai antes do clique em "Reveal secret".
- [ ] Depois de carregar a página, a barra de endereço não mostra mais o `#...`.
- [ ] Link com senha: pede a senha. A senha errada mostra erro e permite tentar de novo. A certa mostra o segredo.
- [ ] Link com prazo de 1 hora não aberto: 404 depois de expirar. Para testar, reduzir o TTL temporariamente.
- [ ] Link sem o fragmento ou com o fragmento cortado: mensagem de link incompleto, e o segredo **não** é consumido.
- [ ] Mais de 20 criações em uma hora pelo mesmo IP: "Too many links, try again later."
- [ ] No console do Upstash: a chave `s:<id>` contém só base64 do age e some depois da abertura.
- [ ] Os logs das functions no Netlify não contêm corpo, id nem IP.
- [ ] A CSP continua bloqueando conexões para qualquer origem que não seja a do próprio site.
- [ ] O fluxo funciona em Chrome, Firefox e Safari (R2.5).
