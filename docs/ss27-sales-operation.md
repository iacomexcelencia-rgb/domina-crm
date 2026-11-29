# Sergipe Summit 2027 — operação preparada

## Escopo

Operação restrita à conta, ao funil **Fábrica de Mentores** e a um canal DOMINA Mirror escolhido pelo administrador. O rascunho começa com IA e envios à base desligados. A IA responde somente mensagens recebidas nesse canal quando a operação for explicitamente ativada; os outros clientes e canais não são alterados.

O funil avança para **Link enviado** apenas após confirmação técnica do envio. Comprovante ou mídia levam a **Pagamento pendente** e atendimento humano; só a verificação da transação no PagBank, registrada por administrador no card, conclui **Comprou**. O resumo operacional do SS27 é separado das notas humanas.

Para 1 ingresso, os links configurados em 13/10/2026 são Pix R$ 357 e cartão R$ 397. O administrador deve conferir os checkouts antes de ligar a IA. Para 2–4 ingressos e condições de 5+, a IA solicita um link específico à equipe; não multiplica o preço nem envia o checkout de 1 ingresso.

## Disparo da base

**Nova campanha, na conta do proprietário, abre o formulário DOMINA Mirror em vez do wizard de templates Meta.** O usuário digita texto livre, vê a prévia, busca e marca contatos um a um, escolhe todos ou combina etiquetas, e agenda. O teste manual de até três números próprios/familiares é explicitamente confirmado na tela; os demais não entram automaticamente. A fila envia individualmente pelo servidor. A lista de participantes anteriores não contém prova de aceite para ofertas por WhatsApp. O texto inicial com opção de saída não substitui a autorização prévia exigida pela [política do WhatsApp Business](https://business.whatsapp.com/policy/preview?lang=pt_BR). Para selecionar mais de três ou enviar por todos/etiquetas, a agenda só aceita destinatários com `consent_at` e `consent_source` registrados; não inferir isso dos 1.985 participantes.

O mecanismo usa registro de origem e data do aceite por destinatário, opt-out, uma tentativa por vez, intervalo mínimo de 120 segundos no envio real, janela 09h–20h em America/Fortaleza e sem repetição automática de resultado incerto. A seleção manual de teste se desliga após a última mensagem. Os flags `EVENT_SALES_OUTREACH_WORKER_ENABLED` e `EVENT_SALES_FOLLOWUP_WORKER_ENABLED` ficam desligados até homologação. Não variar mensagens para burlar detecção de spam.

## Follow-up e exceções

Após uma resposta comercial efetivamente enviada (não apenas o link), as duas tentativas são programadas para 2h e 20h depois; só saem dentro de 24h da última mensagem do cliente, entre 09h e 20h, sem nova resposta, opt-out, compra, pagamento em verificação, pausa ou atribuição humana. A segunda exige a primeira enviada há pelo menos 4h. Cada retomada consulta pelo menos as últimas 20 mensagens disponíveis e a memória do card. Respostas novas cancelam a sequência. Silêncio não desqualifica automaticamente. Recusa explícita e pedido de não receber colocam o negócio em **Desqualificados** e suprimem futuros envios.

Pedidos especiais, problemas de pagamento, comprovantes e pedidos de pessoa são atribuídos ao criador da operação, desligando a resposta automática nessa conversa.

## Publicação e validação

1. A migration `20261013210000_event_sales_operation.sql` foi validada em uma transação com `ROLLBACK` e aplicada ao banco existente da Fábrica de Mentores em 13/10/2026. A tabela da operação foi consultada vazia após a aplicação. Conferir RLS e RPCs nos testes de integração.
2. Confirmar com Suzy data, local, programação, conteúdo do ingresso, preços, links e procedimento de confirmação; corrigir divergências do site. O canal pode ser qualquer Mirror escolhido nesta conta, inclusive número pessoal para testes; nunca alterar canais de outras contas.
3. Testar um lead sintético com IA desligada e ligada: pergunta, 1 ingresso Pix/cartão, 2 ingressos, comprovante, opt-out, atendimento humano e tentativa de marcar ganho sem confirmação. Conferir o card, a fila e a notificação de atribuição.
4. Testar o worker com flags de outreach desligados, depois o follow-up de forma isolada e sem destinatário externo real. Validar pausa, expiração, mensagens concorrentes, janela de horário e falha pós-envio sem duplicação.
5. A fila SS27 roda no **worker Mirror existente**, sem criar outro serviço Railway. `EVENT_SALES_WORKER_ENABLED` controla o processamento; `EVENT_SALES_OUTREACH_WORKER_ENABLED` e `EVENT_SALES_FOLLOWUP_WORKER_ENABLED` controlam separadamente os dois tipos de envio. A operação só consulta a conta do proprietário. Preservar o volume `/app/.mirror-sessions` e os canais já conectados ao publicar o worker.
6. Publicar a aplicação pelo procedimento canônico `scripts/deploy-vercel-production.ps1`, depois o worker Mirror pelo procedimento do projeto. Fazer smoke test autenticado no ambiente publicado. Não iniciar disparos em massa no deploy.

## Atendimento consultivo — 20/10/2026

- Migração aditiva `20261020190000_event_sales_conversation_memory.sql`: memória de nome, perfil, objetivo, objeção, quantidade, pagamento e próximo passo em `deals.event_sales_context`, com resumo separado das notas humanas.
- Primeira resposta apresenta Lexa; qualificação progressiva não bloqueia uma compra direta. FAQ após link responde à dúvida e orienta o próximo passo. Primeiro lote informado pelo organizador, sem prazo ou escassez inventados.
- Mais de um ingresso: card em Interessado e conversa atribuída ao criador da operação para link especial. Pagamento continua com confirmação exclusivamente humana.
- Groq `openai/gpt-oss-120b` passou sete cenários sintéticos com a configuração desta conta; nenhuma mensagem WhatsApp foi enviada por esses testes. O modelo 20b apresentou desvios e erros de formato. A cota gratuita continua sendo uma limitação externa real.
- Aplicação publicada em `dpl_2jnYPcJosAvhbjnvystoj3JghokJ`. Worker não atualizado nesta publicação, respeitando a decisão anterior do proprietário; retomadas contextuais dependem dessa publicação e da ativação do flag. A tela exibe o estado real do heartbeat, não uma promessa de ativação.

### Tentativa autorizada de ativação — 20/10/2026

- Proprietário autorizou atualizar o worker e ligar follow-ups. Reforço de escopo publicado no CRM em `dpl_6tsFyKRNM6RTkHbMZvFByYh19UZ3`: `other` sempre encaminha ao humano, não fornece conteúdo externo e suprime retomadas. 30 testes e avaliação real Groq com conversa fictícia passaram.
- Destino conferido: workspace Sistema Vencedor, projeto DOMINA Mirror, serviço domina-mirror, ambiente production, volume `/app/.mirror-sessions`.
- Pré-requisito `ENCRYPTION_KEY` configurado com o valor existente do CRM, sem expor a chave nem reiniciar o serviço.
- Railway recusou o upload: `Deploys have been paused temporarily`. Status oficial de 20/10 às 19:10 UTC confirmou builds pausados em todos os workspaces; serviços existentes não afetados.
- `EVENT_SALES_FOLLOWUP_WORKER_ENABLED` foi mantido em `false` via `--skip-deploys` após a recusa, para não ativar a versão antiga acidentalmente. Worker antigo preservado. Autorização não foi revogada; publicação e ativação ainda dependem da recuperação da plataforma. Envios à base continuam desligados na operação.

### Correções da auditoria do atendimento — 20/10/2026

- Publicação CRM `dpl_3Lm8k6mZnJjem8WzAynsgDcXkLkN`, produção READY, base Git `0f71495` com alterações locais preservadas. Build remoto concluído; sem deploy Railway.
- Respostas factuais são montadas com trechos do cadastro aprovado e preços configurados, não com alegações livres do modelo. Detalhes ausentes exigem confirmação humana.
- Quantidade exige evidência nas mensagens do cliente; não inferir um ingresso de “minha vaga” ou “Pix”. `quantityConfirmed` distingue confirmação de memória legada. Múltiplos ingressos continuam na fila humana.
- Acolhimento do perfil usa primeiro nome, contexto do evento e uma pergunta consultiva antes do fechamento. Intenção de compra explícita pula a qualificação.
- Resumo distingue objeção atual de anterior, mantém próximo passo e registra objeção mesmo se o modelo omitir a extração. `quantityConfirmed=false` limpa quantidade presumida.
- 38 testes automatizados, typecheck e lint direcionado passaram. Cinco turnos sintéticos sequenciais com o Groq configurado passaram; nenhum WhatsApp enviado pela avaliação. Houve uma falha transitória de JSON do provedor numa tentativa anterior; a versão não elimina falhas externas/cotas.
- Roteiro salvo somente na operação SS27. Card da Sophie corrigido: quantidade a confirmar, objeção anterior, Pix, confirmação da quantidade como próximo passo. Etapa Link enviado preservada porque o link foi de fato enviado; notas humanas não alteradas.
- Envios à base continuam desligados; retomadas permanecem inativas até a publicação do worker anteriormente bloqueada pela Railway.
- Verificação pós-deploy: roteiro novo visível em `/agents`, IA ligada, snapshot `artifacts/lexa-consultiva-publicada-20261020.jpg`; releitura do banco confirmou resumo, contexto e etapa do card. Logs Vercel da versão nova: zero registros `level:error` na consulta de dez minutos. Console do navegador continua registrando `fetchCapabilities error`, observado também antes deste deploy; não tratado como corrigido. Drains/monitoramento contínuo não auditados nesta entrega. Próximo atendimento WhatsApp real ainda depende de nova mensagem do usuário.

## Correção da Fabi e processamento independente — 22/10/2026

- A regra atual substitui as exceções antigas de "compra direta" descritas acima: mesmo que o cliente já informe a quantidade e o pagamento, a Fabi guarda ambos, agradece e pergunta nome, atuação, nicho e empresa em mensagens curtas, uma pergunta por vez, antes do checkout. Não repete informações já fornecidas. Para múltiplos ingressos, encaminha ao humano depois dessa qualificação; nunca usa o link unitário.
- O roteiro salvo em `/agents` foi alinhado com essa regra e conferido após recarga. A versão do CRM `dpl_8f3BY7oeqbqsVDTqtfAuGgXRCZzM` está `READY` em produção. A entrada "No pix" deixou de depender da chamada ao modelo quando é uma resposta simples; o sistema preserva quantidade/Pix e continua a pergunta pendente.
- A migração `20261022110000_event_sales_inbound_queue.sql` foi aplicada ao projeto existente `fabricadementores`. Verificação: fila e função de reivindicação presentes, zero jobs e `async_inbound_enabled=false`. Nenhum disparo à base foi iniciado. O trigger é restrito à conta da operação e ao canal selecionado.
- O processador independente está em `workers/event-sales-inbound` e `Dockerfile.fabi-inbound`. Ele foi validado localmente, mas **não foi publicado nem ativado**. Em 22/10, o workspace Sistema Vencedor estava acessível pelo login Google e o projeto DOMINA Mirror aparecia online; GitHub não é requisito para publicar pelo CLI. A Railway, porém, anunciou incidente geral e informou que builds para workspaces Trial ainda estavam indisponíveis. No projeto, o botão `Add` respondeu `Access Denied — Deploys have been paused due to an upstream issue`. A autorização do CLI não foi concluída e nenhuma implantação foi solicitada. Até a recuperação da plataforma, a Fabi continua usando a rota síncrona da Vercel; o risco de timeout de 60 segundos em casos que exigem o modelo ainda existe. Não marcar a correção da capacidade como concluída antes de publicar o serviço, conferir os logs e ligar a flag somente desta operação.
- Depois de autenticar na Railway: criar serviço separado no mesmo projeto/ambiente, sem volume WhatsApp; configurar `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `ENCRYPTION_KEY` com os valores já usados, `EVENT_SALES_INBOUND_WORKER_ENABLED=true`; publicar o Dockerfile da Fabi e confirmar o processo saudável. Só então atualizar `async_inbound_enabled=true` na operação SS27, sem mexer no worker Mirror compartilhado com Kleisso. Testar um lead controlado e conferir mensagem, job, outbound e card. Em falha persistente, transferir ao humano.

### Alternativa publicada com Supabase Cron — 22/10/2026

- A orientação Railway acima ficou histórica: a fila agora é processada por `POST /api/event-sales/inbound-queue` na Vercel, acionada por `pg_cron` e `pg_net` no projeto Supabase existente. O worker Mirror compartilhado com Kleisso não foi atualizado nem reiniciado.
- Migração aditiva `20261022150000_event_sales_inbound_http_dispatch.sql` aplicada ao projeto `fabricadementores`: `pg_cron`, `pg_net`, trigger de wake-up, recuperação de jobs interrompidos e limite global de três atendimentos Fabi simultâneos. O agendador acorda a cada 10 segundos, mas só chama a Vercel quando há item devido, travado ou falha ainda não encaminhada; fila vazia não gasta invocação.
- Segredo exclusivo de 256 bits salvo no Supabase Vault (`fabi_inbound_queue_secret`) e na variável Secret de produção da Vercel (`EVENT_SALES_INBOUND_QUEUE_SECRET`). O valor não integra repositório, documentação ou frontend. A rota aceita somente POST autenticado; conta e operação são fixadas no servidor e no RPC.
- Build local, typecheck, lint direcionado e 40 testes direcionados passaram. A suíte completa passou com 849 testes após corrigir uma adulteração não determinística em um teste preexistente de token; código de produção de tokens não foi alterado. Deploy canônico `scripts/deploy-vercel-production.ps1` concluído em `dpl_DGR48HNGMWEDsrqyHJHsQyK3D6Cb`, READY e vinculado a `https://dominacrm.vercel.app`. A chamada de verificação Supabase → Vercel retornou HTTP 200 com cinco contadores em zero; após a otimização, despacho com fila vazia retornou NULL (nenhuma requisição).
- A operação `58384ca9-a7e3-4953-91af-52747baafa31` na conta `871ea986-9d9b-4d7b-a0f8-da44687a1de3` foi verificada `running`, IA ligada, canal `f1f4d673-9485-4cae-bab6-852ded669c11`, e `async_inbound_enabled=true`. Outras contas não foram ativadas; campanhas à base permanecem desligadas.
- Próxima validação: mensagem real enviada de número controlado à Fabi, seguida de verificação de job, resposta na fila Mirror e resumo/etapa no card. Se houver falha repetida, o job é atribuído ao humano. A cota/latência do provedor de IA e a entrega efetiva do WhatsApp continuam dependências externas.

### Pagamentos e tom da Fabi — 22/10/2026

- As regras antigas sobre link Pix e transferência automática de múltiplos ingressos, registradas nas seções históricas acima, foram substituídas. Para Pix, o valor é R$ 357 por ingresso; a Fabi calcula o total para a quantidade confirmada e informa a chave CNPJ `14260425000144` e o favorecido `LUCENA E SEROA EDUCAÇÃO CORPORATIVA LTDA`. Não envia link Pix.
- Para cartão, o checkout aprovado é `https://pag.ae/82gBnUjwa`, R$ 397 por ingresso; o cliente pode tocar em **Editar** para ajustar a quantidade e deve conferir o total antes de pagar. Pedidos de desconto, cupom ou condição especial continuam com atendimento humano. Comprovante não confirma compra: a equipe verifica o recebimento.
- Depois de coletar nome, atuação, nicho e empresa, a Fabi acolhe o contexto e pergunta a forma de pagamento de maneira mais natural, sem repetir dados já informados. Mensagens de teste só devem ser enviadas pelo operador; nenhuma campanha à base é iniciada por esta atualização.

