# Status Vital

Página pública de status dos produtos da Vital (`https://status.vitalerp.tech`), gerada de forma estática com Node 22 + TypeScript e publicada no GitHub Pages.

## Como funciona

O workflow em [`.github/workflows/sonda.yml`](.github/workflows/sonda.yml) é dividido em dois jobs com permissões mínimas:

```
[GitHub Actions (cron 5 min)]
        |
  Job 1: sonda (contents: write)
        |-- restaura state.json da branch órfã "data"
        |-- npm run probe (verifica urlControle; se ok, consulta status.config.json)
        |       |-- aplica anti-oscilação (2 falhas seguidas)
        |       |-- abre/fecha incidentes e envia aviso no Telegram
        |       '-- grava data/state.json -> push --force na branch "data"
        |-- npm run build (data/state.json + content/*.md -> dist/)
        '-- envia artefato do Pages (actions/upload-pages-artifact)
        |
  Job 2: publicar (pages: write, id-token: write, environment: github-pages)
        '-- deploy no GitHub Pages (status.vitalerp.tech)
```

O histórico das sondas fica isolado na branch órfã `data` (arquivo `state.json`), mantendo a `main` limpa e sem commits automáticos (e o push em `data` não dispara o workflow novamente).

## Como rodar localmente

```bash
npm ci
npm run probe -- --dry   # testa as checagens sem gravar estado nem enviar Telegram
npm run build            # gera o site estático em dist/
npm test                 # executa a suíte de testes (vitest)
npm run typecheck        # verifica os tipos (tsc --noEmit)
```

Para gravar localmente em `data/state.json` sem disparar mensagens no Telegram:

```bash
SEM_TELEGRAM=1 npm run probe
```

## Como adicionar um componente

Edite `status.config.json` dentro do grupo desejado (ou crie um novo grupo):

```json
{
  "id": "erp-novo",
  "nome": "Novo serviço",
  "descricao": "Descrição curta exibida ao usuário",
  "url": "https://exemplo.vitalerp.tech/health",
  "esperado": 200,
  "json": { "caminho": "status", "em": ["ok"] },
  "latenciaMaxMs": 4000
}
```

- Sem `esperado` nem `json`, qualquer resposta HTTP 2xx é aceita.
- Quando `json` está definido sem `esperado`, o corpo JSON é avaliado mesmo em HTTP 503.

## Manutenção programada e incidente manual

1. Copie o modelo correspondente:
   - `content/manutencoes/_modelo.md.exemplo` para `content/manutencoes/AAAA-MM-DD-nome.md`
   - `content/incidentes/_modelo.md.exemplo` para `content/incidentes/AAAA-MM-DD-nome.md`
2. Preencha o frontmatter (`componentes` aceita IDs de componente ou ID de grupo, como `erp`).
3. Datas no formato `AAAA-MM-DD HH:mm` são interpretadas no horário de Brasília (UTC-03:00); datas ISO com fuso também são aceitas.
4. Faça commit e push na `main`. O workflow executa imediatamente e publica a atualização.

## Secrets do repositório

Configure em **Settings > Secrets and variables > Actions**:

| Secret | Obrigatório | Descrição |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Sim (para alertas) | Token do bot criado no `@BotFather`. |
| `ALERT_CHAT_ID` | Sim (para alertas) | ID do chat, grupo ou canal de destino. |
| `ALERT_THREAD_ID` | Não | ID do tópico (quando o grupo usa tópicos). |

Se os secrets do Telegram não estiverem definidos, a sonda continua rodando normalmente sem enviar mensagens.

## Como o Telegram é usado

Os alertas são disparados **apenas em mudança de estado** (abertura, mudança de gravidade e normalização do incidente) em texto puro, sem emojis e sem expor URLs internas de health check ou tokens. Se um envio falhar, a sonda tenta reenviar o aviso pendente na próxima execução.

## Publicação no GitHub Pages

1. Crie o repositório público no GitHub e envie a branch `main`.
2. Em **Settings > Pages**, selecione **Source: GitHub Actions**.
3. No provedor de DNS do domínio `vitalerp.tech`, crie um registro `CNAME` para `status` apontando para `<usuario-ou-org>.github.io`.
4. Em **Settings > Pages > Custom domain**, confirme `status.vitalerp.tech` (o arquivo `site/CNAME` já define o domínio) e marque **Enforce HTTPS**.

## Disparador (Cloudflare Worker)

O `schedule` do GitHub Actions não serve para "tempo real": medimos execuções agendadas de 8 em 8 horas em repositório público. Por isso um Worker do Cloudflare (`worker/`) chama a API do GitHub a cada 5 minutos e dispara o `sonda.yml` (`workflow_dispatch`). O cron do workflow continua como reserva. O Worker só dispara: quem checa, grava o estado e publica a página é o workflow.

Não mexe em DNS: o domínio continua na Hostinger apontando para o GitHub Pages.

**Instalação (uma vez)**

1. No GitHub, crie um token *fine-grained* (Settings, Developer settings, Personal access tokens): repositório só `matheusffer/VitalStatus`, permissão **Actions: Read and write** (e nada mais), com validade de 1 ano.
2. Na pasta `worker/`, entre na conta Cloudflare: `npx wrangler login`.
3. Cadastre o token como segredo: `npx wrangler secret put GITHUB_TOKEN` (cole quando pedir).
4. Publique: `npx wrangler deploy`.
5. Confira na aba Actions: devem aparecer execuções `workflow_dispatch` a cada 5 minutos.

**Segunda opinião (contra incidente falso)**

Em 14/12/2026 o runner do GitHub ficou ~10 min sem alcançar ERP, Via Supply e Vendas Ativa ao mesmo tempo, enquanto PDV e Talk respondiam. O log do Traefik do ERP confirmou que os pedidos da sonda nem chegaram à VPS (e o ERP respondia 200 à própria VPS), mas a página registrou incidente e pintou as barras de vermelho. Por isso o Worker, que sai de outra rede, também checa:

1. A cada tick, o Worker lê `status.config.json` da `main` (se o GitHub falhar, usa a cópia embutida no deploy) e roda **a mesma checagem** de `scripts/lib/check.ts`.
2. Manda o resultado no input `externo` do `workflow_dispatch`. Execução manual, cron e push não têm esse input: valem só as checagens do runner.
3. A sonda (`scripts/lib/externo.ts`) aplica **"melhor de duas"**: se o Worker viu o componente *melhor* que o runner, vale o do Worker. O contrário nunca vale: o Worker vendo falha onde o runner viu ok não abre incidente. Quando o Worker corrige, o log do run mostra `[EXTERNO] <id>: a sonda viu 'fora', o Worker viu 'ok'`.
4. Um serviço só conta como com problema quando **os dois pontos** falham. Queda real continua sendo detectada. Queda visível só de uma região não é.
5. O veredito vale por 5 min (reexecutar um run antigo não reaproveita o do passado) e, se for inválido, a sonda segue só com a checagem local e diz isso no log.
6. Se a checagem do Worker quebrar, ele dispara a sonda do mesmo jeito, sem o input. Se o GitHub recusar o input (HTTP 422, workflow ainda sem ele), o Worker redispara sem o input.

Componente novo no `status.config.json` entra na segunda opinião sem redeploy. Mudança em `worker/` ou em `scripts/lib/check.ts` (a lógica de checagem do Worker) exige `npx wrangler deploy`. Ordem segura numa mudança que mexe nos dois lados: mergear a PR primeiro, depois publicar o Worker.

**Barras de 90 dias**: dia com até 15 min fora (`QUEDA_BREVE_MAX_MIN` em `scripts/lib/estado-exibicao.ts`) fica âmbar, com o texto "N min fora do ar (queda breve)". Vermelho só acima disso. O uptime em % não muda.

**Operação**

- Token vencido ou revogado: o Worker falha com HTTP 401/403/404 (aparece em *Workers, vital-status-disparador, Logs/Observability*) e a página passa a mostrar "verificações atrasadas". Gere outro token e rode o passo 3 de novo.
- Renove o token antes de vencer (anote a data).
- Para mudar a frequência, edite `crons` em `worker/wrangler.toml` e rode `npx wrangler deploy`.

## Limitações conhecidas

- O `schedule` (`cron`) do GitHub Actions é *best-effort* e pouco confiável em repo público (chegou a 8 h entre execuções): o disparo a cada 5 minutos vem do Worker do Cloudflare (seção acima); o cron do workflow fica só como reserva.
- **O GitHub desativa workflows agendados de repositório público após 60 dias sem atividade** (commits, PRs ou execuções manuais): se a página passar a exibir o aviso de verificações atrasadas, abra a aba **Actions** no repositório e reative o workflow (ou execute manualmente via *Run workflow*).
- Se o próprio runner do GitHub Actions ficar sem acesso à internet (falha na checagem de `padroes.urlControle`), a sonda ignora a rodada e preserva o estado anterior, evitando alarme falso de queda geral.
- Com intervalo de 5 minutos e `falhasParaConfirmar: 2`, a detecção de incidentes leva até ~10 minutos por escolha, para evitar alarmes falsos por oscilação momentânea.
