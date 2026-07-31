# DOMINA CRM - Handoff

Atualizado em: 29/07/2026

## Leitura obrigatoria

Este documento registra o ponto exato de retomada do reposicionamento:

- DOMINA Essencial;
- Radar com creditos;
- cobranca Asaas;
- entrada automatica de leads no funil;
- retirada de Campanhas, Automacoes, Fluxos e Agentes IA;
- futuro beta controlado do Mirror com envio.

O trabalho esta parcialmente implementado no checkout local. A migration nova
FOI aplicada e validada no Supabase de producao em 29/07/2026. O conjunto de
alteracoes foi publicado na Vercel no mesmo dia e esta ativo no dominio oficial.

Nao considerar a entrega concluida antes de integrar as pendencias, executar a
bateria completa de testes e seguir o procedimento canonico de publicacao.

## Producao atualmente em uso

- Aplicacao: https://dominacrm.vercel.app
- Projeto Vercel: `dominacrm`
- Equipe Vercel: `OMaestrodaIA`
- Project ID: `prj_8YvglEPYOVXcThTeth5thJV9Vxph`
- Team/Org ID: `team_HUL6LZMLyz7jD2pPXif40Rgr`
- Supabase: projeto `fabricadementores`
- Railway: projeto `upbeat-liberation`, servico `domina-crm`
- Railway hospeda somente o worker persistente do DOMINA Mirror.
- Vercel hospeda somente o CRM Next.js.

A conta da Fabrica de Mentores esta em uso real. Preservar contatos, funis,
conversas, configuracao e sessao do Mirror durante todo o rollout.

## Produto aprovado

### Planos

- DOMINA Essencial: R$ 37,99 por mes, ate 3 usuarios, Radar e Mirror somente
  leitura.
- DOMINA Completo: R$ 47,99 por mes, com envio e recebimento pelo Mirror.
- O Completo deve aparecer como beta controlado e nao possuir checkout publico
  para contas nao autorizadas.
- Trial: 14 dias, sem cartao, com 100 leads validos do Radar uma unica vez.
- Assinante ativo: 20 creditos gratuitos por ciclo mensal, sem acumulacao.
- Pacotes Radar:
  - 100 creditos por R$ 19,90;
  - 300 creditos por R$ 49,90;
  - 1.000 creditos por R$ 129,90.

### Escopo do CRM

O DOMINA passa a ser um CRM simples e de alta performance para empresarios que
precisam organizar contatos, WhatsApp, prospeccao e funis.

Campanhas, Automacoes, Fluxos e Agentes IA saem da experiencia. As tabelas
antigas permanecem temporariamente para rollback.

O recurso leve `/api/ai/draft` deve continuar disponivel para sugestoes e
rascunhos. Agentes autonomos ficam bloqueados.

## Estado do codigo atual

### 1. Migration aditiva criada e aplicada

Arquivo:

- `supabase/migrations/20260728120000_domina_essential_billing_radar_intake.sql`

Inclui:

- metadados de plano e provedor de cobranca em `accounts`;
- limite padrao de 3 membros;
- flags de ativacao:
  - `essential_billing_enabled`;
  - `radar_credits_enabled`;
  - `lead_intake_enabled`;
  - `mirror_send_enabled`;
  - `mirror_send_beta_enabled`;
- trial futuro de 14 dias;
- pedidos e eventos idempotentes de billing;
- livro-razao, lotes, reservas e consumo FIFO de creditos do Radar;
- concessao unica de 100 creditos no trial;
- concessao mensal de 20 creditos sem carregar o saldo mensal anterior;
- pacotes com validade de 12 meses;
- etapa de entrada configuravel por funil;
- fila e RPCs de classificacao de leads;
- RLS, indices, protecoes e grants.

Regra de seguranca:

- flags novas ficam desligadas para contas ja existentes;
- novas contas recebem os recursos novos conforme os defaults da migration;
- isso evita mudar silenciosamente a conta da Fabrica de Mentores.

Aplicacao em producao:

- projeto confirmado: `fabricadementores` (`vjzoxwufoaubofcdkauh`);
- validacao integral executada primeiro dentro de `BEGIN`/`ROLLBACK`;
- aplicacao definitiva concluida no SQL Editor com papel `postgres`;
- versao `20260728120000` registrada em
  `supabase_migrations.schema_migrations`;
- sete tabelas, novas colunas de `accounts` e nove RPCs confirmados pela API
  REST com a `service_role`;
- flags das contas existentes permaneceram desligadas.

### 2. Limite de equipe

Arquivo:

- `src/app/api/account/invitations/route.ts`

Estado:

- bloqueia convite que ultrapasse `accounts.max_members`;
- considera membros ativos e convites pendentes;
- valor padrao esperado: 3.

Falta validar com RLS e fluxo real de convite apos a migration.

### 3. Asaas

Arquivos:

- `src/lib/billing/asaas.ts`
- `src/lib/billing/asaas.test.ts`
- `src/app/api/billing/asaas/checkout/route.ts`
- `src/app/api/billing/asaas/checkout/route.test.ts`
- `src/app/api/billing/asaas/webhook/route.ts`
- `src/app/api/billing/asaas/webhook/route.test.ts`

Implementado:

- catalogo Essencial, Completo e tres pacotes Radar;
- checkout por Pix, boleto e cartao;
- Essencial publico;
- Completo bloqueado sem `mirror_send_beta_enabled`;
- pedidos idempotentes;
- webhook idempotente;
- ativacao, renovacao, atraso, cancelamento e estorno;
- concessao dos creditos do pacote somente apos confirmacao.

Variaveis ainda precisam ser configuradas:

- `ASAAS_API_KEY`
- `ASAAS_API_URL` (sandbox durante homologacao; producao depois)
- `ASAAS_WEBHOOK_TOKEN`

Nunca registrar valores dessas chaves neste documento, Git ou logs.

Rota e testes de billing estao alinhados; a bateria completa passou antes da
publicacao.

Concluido localmente em 2026-07-29:

- tela de checkout para Essencial e pacotes Radar;
- Pix, boleto e cartao na interface;
- Completo continua fora do checkout publico;
- painel de assinatura corrigido para trial de 14 dias;
- extrato de creditos disponivel no Radar.

Ainda falta:

- homologacao sandbox do Asaas e webhooks reais;
- configuracao segura das variaveis na Vercel;
- `ASAAS_API_KEY`, `ASAAS_API_URL` e `ASAAS_WEBHOOK_TOKEN` nao estao
  configuradas no ambiente local nem na Vercel de producao.
- sem essas variaveis, login e uso normal continuam funcionando; somente a
  criacao de cobranca retorna servico indisponivel.

### 4. Radar com creditos

Arquivo alterado:

- `src/lib/radar/server.ts`

Implementado parcialmente:

- contas com `radar_credits_enabled` consultam saldo;
- pesquisa e limitada ao saldo disponivel;
- reserva ocorre antes da consulta ao Places;
- somente leads novos, validos, com telefone e salvos consomem credito;
- duplicados, falhas e telefone invalido nao devem consumir;
- reserva e finalizada com o consumo real, inclusive em erro.

Concluido localmente em 2026-07-29:

- saldo e extrato adicionados ao `RadarSnapshot`;
- saldo, alerta baixo e botao `Adicionar creditos` na interface;
- interface dos tres pacotes;
- quantidade solicitada limitada ao saldo;
- saldo zerado bloqueia nova busca;
- limite de 10 pesquisas automaticas por hora e por conta;
- testes unitarios do limite.

Ainda falta:

- testes de integracao do ciclo reservar/finalizar em banco de teste;
- confirmar que contas antigas com flag desligada continuam sem alteracao;
- verificar custo real e quantidade retornada pelo Google Places.

### 5. Landing e navegacao

Arquivos:

- `src/app/page.tsx`
- `src/app/landing.module.css`
- `src/components/layout/sidebar.tsx`

Implementado:

- landing reposicionada para organizacao comercial, Radar, funis e WhatsApp;
- precos, trial e pacotes apresentados;
- Completo identificado como beta;
- Campanhas, Automacoes, Fluxos e Agentes IA removidos da barra lateral.

Validacao focada de landing/sidebar passou em typecheck e lint durante o
desenvolvimento isolado. Precisa ser revalidada no conjunto integrado e em
desktop/mobile.

### 6. Modulos antigos bloqueados

Arquivos centrais:

- `src/lib/product-access/modules.ts`
- `src/lib/product-access/modules.test.ts`
- `src/lib/product-access/unavailable-page.tsx`
- layouts em:
  - `src/app/(dashboard)/broadcasts/layout.tsx`
  - `src/app/(dashboard)/automations/layout.tsx`
  - `src/app/(dashboard)/flows/layout.tsx`
  - `src/app/(dashboard)/agents/layout.tsx`
- varias rotas em `src/app/api/ai`, `src/app/api/automations`,
  `src/app/api/flows`, `src/app/api/v1/broadcasts` e
  `src/app/api/whatsapp/broadcast`;
- `src/components/dashboard/quick-actions.tsx`.

Implementado:

- paginas retornam indisponibilidade profissional;
- APIs antigas retornam HTTP 410, resposta padronizada e `no-store`;
- atalhos antigos foram removidos;
- `/api/ai/draft` foi preservada;
- nenhuma tabela ou dado antigo foi removido.

Validacao focada:

- 9/9 testes passaram;
- lint focado sem erros;
- `git diff --check` passou.

Revisar textos em PT-BR no navegador. O PowerShell exibiu alguns caracteres
acentuados de forma incorreta; confirmar se e apenas codificacao do terminal ou
se os arquivos precisam ser salvos novamente em UTF-8.

### 6.1 Reativacao exclusiva para admin global - 29/07/2026

Por solicitacao da proprietaria, os quatro modulos preservados foram
restaurados exclusivamente para administradores globais ativos:

- Campanhas (`/broadcasts`);
- Automacoes (`/automations`);
- Fluxos (`/flows`);
- Agentes IA (`/agents`).

Controles aplicados:

- os quatro links aparecem na barra lateral somente quando
  `isPlatformAdmin` e verdadeiro;
- cada layout valida novamente `platform_admins` no servidor;
- as paginas mantem a verificacao cliente ja existente;
- APIs interativas foram restauradas, mas o middleware retorna HTTP 403 para
  usuarios comuns;
- campanhas via API v1 mantem a verificacao de admin global propria;
- crons continuam protegidos por `AUTOMATION_CRON_SECRET`;
- execucoes autonomas de Fluxos, Automacoes e resposta automatica de IA
  ignoram recursos cujo criador nao seja um admin global ativo.

Verificacao:

- admin global ativo confirmado: `omaestrodaia@gmail.com`;
- typecheck aprovado;
- lint sem erros, apenas 12 avisos preexistentes fora do escopo;
- 76 arquivos de teste e 667 testes aprovados;
- build local e build Vercel concluidos com 74 paginas;
- deployment `dpl_ErvWx5pmVEektK76sDzWGMovMP4J` em estado `Ready`;
- alias oficial `https://dominacrm.vercel.app`;
- `/flows` sem sessao redireciona para `/login` com HTTP 307;
- `/api/flows` sem sessao responde HTTP 401;
- logs do deployment sem falhas de runtime apos os smoke tests.

### 7. Entrada automatica de leads

Arquivos criados:

- `src/lib/lead-intake/types.ts`
- `src/lib/lead-intake/validation.ts`
- `src/lib/lead-intake/process-first-inbound.ts`
- `src/lib/lead-intake/validation.test.ts`
- `src/lib/lead-intake/process-first-inbound.test.ts`
- `src/app/api/lead-intake/route.ts`

Implementado:

- tipos da fila;
- validacao de paginacao;
- classificacao individual e em lote;
- servico para chamar `process_first_inbound_lead`;
- GET da fila e funis;
- POST de classificacao via `classify_lead_intake`;
- idempotencia prevista pelos RPCs da migration.

Testes focados:

- 5/5 passaram.

Concluido em 2026-07-29:

- corrigida a tipagem de `src/lib/lead-intake/validation.ts`;
- `processFirstInboundLead` conectado somente a primeira mensagem
  `customer_inbound`, depois da persistencia da mensagem;
- caminho `phone_outbound` continua retornando antes do intake;
- criado card `Novos leads aguardando classificacao` no Painel;
- criado modal com classificacao individual e em lote;
- criada pagina `/lead-intake`;
- `Lancar no funil` fica oculto na conversa quando
  `lead_intake_enabled = true`;
- criacao manual continua disponivel nos fluxos de contatos importados/manuais;
- contexto de autenticacao atualizado com plano, billing e flags novas.

Pendencias:

- validar os RPCs em banco de teste com os cenarios de um funil, nenhum funil,
  varios funis e retorno antes/depois de 30 dias;
- executar teste visual autenticado do card, modal e pagina.

### 8. DOMINA Mirror Completo

Ainda nao foi iniciado nesta rodada.

Regra aprovada:

- manter o worker atual da Fabrica de Mentores intocado;
- criar worker Railway separado, volume separado e sessoes separadas;
- liberar envio apenas para conta de teste com as flags de beta;
- homologar texto, midia, documentos, falha, confirmacao, reconexao,
  persistencia, deduplicacao e multiplas contas;
- so depois promover para clientes.

Nao ativar `mirror_send_enabled` na Fabrica durante desenvolvimento.

## Alteracoes anteriores ainda presentes no working tree

O checkout ja estava sujo antes deste reposicionamento. Nao reverter alteracoes
sem identificar autoria e finalidade.

Entre os arquivos anteriores estao:

- `Dockerfile.mirror`
- `HANDOFF.md`
- `src/components/pipelines/deal-card.tsx`
- `src/components/pipelines/deal-form.tsx`
- `src/lib/whatsapp/inbound.ts`
- `workers/whatsapp-mirror/index.mts`
- migration de unicidade de conversa;
- testes de nomes, LID/telefone e corrida de conversa;
- `scripts/deploy-vercel-production.ps1`.

Essas alteracoes corrigem problemas reais do Mirror e do funil. Preserva-las.

## Validacao atual

A validacao local mais recente, em 2026-07-29, apresentou:

- `npm run typecheck`: passou;
- `npm run lint -- --quiet`: passou sem erros, com 12 avisos preexistentes;
- `npm test`: 76 arquivos e 661 testes passaram;
- `npm run build`: passou, com 74 paginas estaticas geradas;
- aviso do Next.js: convencao `middleware` depreciada em favor de `proxy`.

Banco e producao tambem foram validados em 29/07/2026:

- migration `20260728120000` aplicada e registrada no Supabase;
- deployment final `dpl_9gvMAt9RVDAkLgHxUPbxdgbFXkDi` em estado `Ready`;
- alias `https://dominacrm.vercel.app` confirmado;
- `/` e `/login` responderam HTTP 200;
- `/dashboard` e `/lead-intake` redirecionaram visitantes sem sessao;
- `/api/lead-intake` respondeu HTTP 401 sem sessao;
- nenhuma falha de runtime encontrada nos 30 minutos apos o deploy.

### Landing comercial publicada em 29/07/2026

A pagina publica foi reposicionada para abrir com o DOMINA Radar e a promessa
de prospeccao continua, mantendo a oferta comercial transparente:

- destaque principal para "Leads infinitos para prospectar";
- 100 leads validos gratuitos no cadastro e 14 dias sem cartao;
- explicacao de que apenas lead novo, valido e com telefone consome credito;
- fluxo Radar -> contato -> WhatsApp -> funil;
- Essencial por R$ 37,99/mes e Completo por R$ 47,99/mes em beta controlado;
- pacotes Radar de 100 por R$ 19,90, 300 por R$ 49,90 e 1.000 por R$ 129,90.

Publicacao canonica:

- deployment `dpl_4f4bwt6UUan93H5kgG3FZLC6y9oh`;
- status Vercel `Ready`;
- alias oficial `https://dominacrm.vercel.app`;
- titulo, H1, preco e oferta de 100 leads confirmados no dominio oficial;
- nenhuma falha de console ou overlay no navegador;
- build local e build Vercel concluidos com 74 paginas.

Para uma nova publicacao, executar:

```powershell
npm run typecheck
npm run lint
npm run test
npm run build
```

Tambem executar testes visuais e funcionais de:

- `/`
- `/login`
- `/dashboard`
- `/radar`
- `/inbox`
- `/pipelines`
- `/billing`
- `/lead-intake`
- checkout e retorno do Asaas.

## Ordem segura de retomada

1. Ler este handoff e `git status --short`.
2. Nao fazer pull, reset, checkout ou restore destrutivo.
3. Finalizar saldo, extrato, pacotes e limites do Radar.
4. Finalizar tela de assinatura e interface de checkout Asaas.
5. CONCLUIDO em 29/07: acesso confirmado ao projeto `fabricadementores`,
   referencia `vjzoxwufoaubofcdkauh`, pelo perfil `Aprova Med`.
6. CONCLUIDO em 29/07: migration validada integralmente com rollback no banco
   remoto antes da aplicacao.
7. Configurar Asaas sandbox e testar webhooks idempotentes.
8. CONCLUIDO em 29/07: migration aplicada no Supabase e registrada como
   `20260728120000`.
9. Ativar flags primeiro numa conta de teste.
10. Executar teste visual autenticado de `/dashboard` e `/lead-intake`.
11. Fazer smoke test sem alterar a Fabrica de Mentores.
12. CONCLUIDO em 29/07: publicado pelo script canonico e validado em `Ready`.
13. Ativar recursos em contas existentes de forma deliberada, nunca em massa.

## Deploy Vercel - caminho obrigatorio

Nunca executar `vercel deploy` diretamente deste checkout. O autor Git local
pode ser `iacomexcelencia-rgb`, que nao pertence a equipe Vercel
`OMaestrodaIA`, causando `Deployment Blocked`.

Usar exclusivamente:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\deploy-vercel-production.ps1
```

O script:

- valida projeto, equipe e IDs corretos;
- cria copia temporaria sem `.git`;
- exclui `.env`, logs, sessoes Mirror e artefatos;
- publica no projeto `dominacrm`;
- evita que o e-mail do commit local bloqueie a Vercel.

Depois:

- confirmar deployment `Ready`;
- confirmar alias `https://dominacrm.vercel.app`;
- executar smoke tests HTTP;
- nao publicar o worker Mirror na Vercel.

## Banco e segredos

- Nao versionar `.env.local`.
- Nao registrar `SUPABASE_SERVICE_ROLE_KEY`, `MIRROR_WORKER_SECRET`,
  `ENCRYPTION_KEY`, chaves Google ou Asaas.
- Antes de `supabase db push`, confirmar o projeto remoto
  `fabricadementores`.
- Fazer migrations aditivas; nao apagar tabelas antigas nesta fase.
- As flags devem ser a fronteira de rollout e rollback.

## Criterio de conclusao

O reposicionamento so pode ser considerado concluido quando:

- migration aplicada e validada;
- trial concede exatamente 100 uma unica vez;
- ciclo ativo concede 20 sem acumulacao;
- duplicados e telefones invalidos nao consomem;
- pacote pago concede saldo uma unica vez;
- quarto membro e bloqueado;
- modulos antigos somem e APIs retornam indisponivel;
- um funil cria oportunidade automaticamente;
- varios funis criam uma unica pendencia;
- classificacao individual e em lote e idempotente;
- Fabrica de Mentores e Mirror atual continuam funcionando;
- typecheck, lint, testes, build e smoke tests passam;
- producao fica `Ready` no dominio oficial.
