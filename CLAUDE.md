# Reader

Leitor de RSS pessoal em colunas, no estilo TweetDeck, publicado no GitHub Pages
(https://denispacheco-prog.github.io/reader/). Sem framework nem etapa de build no
front-end.

- `feeds.opml` — lista de feeds; cada pasta do OPML vira uma coluna. Algumas
  pastas dividem a mesma coluna (`CATEGORY_ALIASES` no `app.js`); não junte as
  pastas no OPML, porque o build e o Fox usam os nomes delas.
- `scripts/build.js` — busca os feeds, normaliza e gera `reader.json`,
  `first-seen.json` e `manchetes.json` (versão leve, lida pelo projeto Fox). Os
  três são saída de build: estão no `.gitignore` e nunca
  devem ser commitados.
- `app.js`, `style.css`, `index.html` — o site.
- `bluesky.js` — coluna opcional do Bluesky. A timeline é lida pelo navegador de
  quem entrou e nunca pode passar pelo build, pelo `reader.json` ou pelo
  repositório, que são públicos (nem usuário, nem contas escondidas).
- `.github/workflows/build-deploy.yml` — build e publicação a cada ~10 min
  (cron-job.org dispara `workflow_dispatch`; o `schedule` do GitHub é só reserva).

## Regras

- **Publicação só com ações oficiais.** A etapa de deploy tem permissão para
  publicar o site: use apenas `actions/*` do GitHub, nada de ações de terceiros
  nem invólucros de "retry". Em 12/11/2026 um invólucro de terceiros
  (`Wandalen/wretry.action@v3`) congelou o site por 6 horas enquanto os builds
  apareciam como concluídos. Veja o comentário no workflow.
- **O projeto é editado em três máquinas.** Rode `git pull` antes de mexer.
- **Pergunte antes de commitar ou dar push.** O dono confirma cada um.
- **Feed novo:** teste com `npm run build` e depois confira o site publicado.
  Alguns sites (Cloudflare, Sucuri) só bloqueiam o build do GitHub; nesses
  casos, use uma busca do Google Notícias `site:` como feed.
- **Rodízio do Início:** a volta da ordem dos blocos (`HOME_ORDER_CYCLE_MS`)
  não pode ter a mesma duração do ciclo de posts de cada bloco
  (`HOME_ROTATION_SIZE` × `HOME_ROTATION_MS`), nem ser múltiplo dele; senão
  parte dos posts nunca aparece na tela.
- **Se o site parar de atualizar:** compare o `generatedAt` do `reader.json`
  publicado com o horário do último build bem-sucedido antes de supor que o
  problema está nos feeds. Se os builds e o `deploy-pages` dizem "success",
  mas o `generatedAt` não muda (mesmo com `X-Cache: MISS`), o travamento é
  do GitHub Pages: em Settings → Pages, troque a fonte para "Deploy from a
  branch", salve, volte **logo em seguida** para "GitHub Actions" e rode o
  workflow à mão (se o primeiro deploy não pegar, rode de novo). Foi o que
  destravou o site em 29/11/2026, depois de 1 hora parado com o status do
  GitHub todo verde. A fonte tem que ficar sempre em "GitHub Actions": em
  "branch", qualquer push publica o `main` cru, sem `reader.json`, e o
  site mostra "não foi possível carregar as notícias".
