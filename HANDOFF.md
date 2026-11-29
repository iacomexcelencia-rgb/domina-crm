# Handoff do DOMINA CRM

Manual de continuidade do produto, do desenvolvimento e da Operação 360. Atualizado em **29 de novembro de 2026**, horário de Fortaleza. Destinado à administração do DOMINA e a quem assumir a manutenção técnica ou comercial.

## 1 Comece por aqui

O DOMINA é um CRM multiempresa para organizar contatos, conversas de WhatsApp, funis e rotinas comerciais. Uma empresa pode usar o CRM por assinatura ou contratar a **Operação 360 — DOMINA IA Gerenciada**, que inclui acompanhamento e otimização contínua da operação de vendas. O DOMINA Avançado é um conjunto de capacidades habilitadas por conta.

**Produção confirmada em 29/11.** O domínio `dominacrm.vercel.app` resolvia para o deployment `dpl_4yGwGSfAxgWe36XSAYJkkDhBEVcw`, publicado em 27/11 e em estado `READY`. A rota `/login` respondeu HTTP 200. A consulta da Vercel não trouxe commit ou manifesto para vincular esse deployment ao checkout. [Aplicação](https://dominacrm.vercel.app) · [Projeto Vercel](https://vercel.com/omaestrodaias-projects/dominacrm)

**Estado do código.** O repositório está na branch `codex/ss27-sales-operation`, HEAD `0f71495`, com mais de 200 entradas locais modificadas, removidas ou não rastreadas, no momento do inventário. Parte da evolução foi publicada por cópias isoladas. Antes de reproduzir ou atualizar produção, reconcilie o commit, o diff autorizado e o manifesto da publicação quando disponível. [Repositório DOMINA CRM](https://github.com/iacomexcelencia-rgb/domina-crm)

**Acesso aos ambientes.** O Supabase de homologação respondeu como ativo. O conector disponível recusou acesso ao banco de produção durante este handoff. A referência de produção consta na configuração local e na documentação operacional. Mantenha a aplicação das migrações, o inventário de contas e os testes atuais de RLS como pontos a confirmar com a equipe que administra o banco.

**Primeira hora de retomada**

1. Confirme o acesso à Vercel, ao Supabase certo e à VPS do Mirror com o responsável por cada ambiente. Registre a versão ativa de cada serviço.
2. Abra o CRM com uma conta autorizada e confira a empresa ativa. Para manutenção global, use o chat geral do DOMINA. Para configuração ou visual de um cliente, use o chat daquela empresa.
3. Inventarie as mudanças locais antes de criar uma cópia isolada. Use dados e canal de WhatsApp de teste em homologação.
4. Para assumir a rotina da Operação 360, abra a fila global e confira quais empresas têm dados, conversas em espera, oportunidades a tratar e falhas de envio. [Central da Operação 360](https://dominacrm.vercel.app/admin/operacao-360)

## 2 Produto e módulos

| Área | Entrada | Escopo |
| --- | --- | --- |
| Dashboard e agenda | `/dashboard` e `/agenda` | Indicadores, compromissos, lembretes, tarefas e responsáveis conforme acesso. |
| Atendimento | `/inbox` | Conversas, grupos, atribuição, etiquetas, estado da conversa e WhatsApp por canal. |
| Contatos e funis | `/contacts` e `/pipelines` | Contatos, negócios, etapas, etiquetas, histórico e movimentações no funil. |
| Radar e entrada de leads | `/radar` e `/lead-intake` | Prospecção, créditos quando aplicáveis e encaminhamento de novos leads. |
| Rotinas e integração | `/agents`, `/broadcasts`, `/automations`, `/flows` e `/integrations` | Agentes, campanhas, agendamentos, automações, fluxos e conexões sob permissões e capacidades. |
| Comercial avançado | `/commercial` e `/analytics` | Catálogo, negócios, propostas e cobrança, além de indicadores e previsão. |
| Conta e plataforma | `/settings`, `/billing`, `/checkout` e `/admin` | Equipe, canais, assinatura, acesso e gestão global. |

**Oferta.** O catálogo Asaas no checkout local define uma assinatura de R$ 79,90/mês. Os códigos `essential` e `complete` convergem para essa mesma assinatura. R$ 129,90 aparece no código como pacote de 1.000 créditos do Radar. Há histórico comercial de faixas 79 e 129. Confira a oferta vigente e os contratos legados antes de alterar cobrança ou comunicação comercial. [Catálogo Asaas](src/lib/billing/asaas.ts)

**Avançado.** O controle central de capacidades distingue `base` e `advanced`. Tarefas, fila de vendas, analytics, integrações Google/Outlook, IA gerenciada e propostas têm estágios diferentes de implantação. A agenda pública com Google foi homologada com dados fictícios. A verificação comercial do OAuth, a habilitação do Outlook e a homologação funcional completa de propostas e cobrança Asaas por empresa seguem como gates documentados a revalidar. A conta Kleisso continua no Base por decisão de produto. [Capacidades](src/lib/product-access/capabilities.ts) · [Roadmap do Avançado](docs/DOMINA-ADVANCED-ROADMAP-STATUS.md) · [Homologação](docs/advanced-staging.md)

**Fila de atendimento.** A última validação funcional registrada em 22/11 confirmou etiquetas de etapa e atendimento humano, filtros combináveis e contagens no menu e no botão. As etapas são agrupadas por funil, com IDs distintos para nomes iguais. As contagens acompanham a busca e os demais filtros. O botão humano aparece apenas em contas com agente ativo. O critério usa a atribuição humana ou a pausa/desativação da IA, conforme o agente ativo no canal. [Componente da fila](src/components/inbox/conversation-list.tsx) · [Critérios das etiquetas](src/lib/inbox/conversation-badges.ts)

## 3 Empresas e controle de acesso

A sessão autenticada determina a empresa ativa. O código combina a autorização do servidor, o contexto propagado às consultas e as políticas RLS do banco. A aplicação tem papéis de equipe por conta. A administração global e a experiência de um cliente são pontos de entrada com permissões distintas.

**Seletor de empresas.** A troca entre a conta principal e a Moving foi validada no onboarding de 18/11. O endpoint `/api/account/companies` restringe a operação à identidade principal, consulta `owner_company_choices()` e chama `switch_owner_company()`. Existe SQL local posterior para listar todas as contas, inclusive futuras, e ocultar o perfil de suporte das listagens da equipe. A aplicação desse SQL no banco de produção e o isolamento entre duas contas comuns ainda precisam de confirmação direta. [Endpoint](src/app/api/account/companies/route.ts) · [Sessões gerenciadas](supabase/migrations/20261118210916_managed_company_sessions.sql) · [Migração do seletor global](supabase/migrations/20261119190646_global_owner_company_selector.sql)

**Consentimento para suporte e tickets.** A solicitação do produto é adicionar um switch em **Configurações → Equipe** para clientes de assinatura comum. A autorização deve liberar a entrada da administração global, criar um ticket com ID e registrar o acesso com data e hora. Revogar o switch deve encerrar a autorização. Operações gerenciadas são exceção à exigência do switch. Em **Admin Global → Empresas/Assinaturas**, o modal solicitado reúne informações da empresa, histórico de tickets, tipo de intervenção, descrição e observações, com os estados em aberto, resolvido e não resolvido.

O código tem uma prévia administrativa com registro em `platform_support_access_logs`. A entrega completa do switch, da revogação e dos tickets segue pendente de comprovação. Para concluir, teste concessão, revogação em sessão já aberta, negação por rota direta e API, isolamento de tickets e exceção para gerenciadas em homologação. Vincule o log ao ticket para rastrear quem autorizou, entrou e encerrou. [Prévia administrativa](src/app/%28dashboard%29/admin/accounts/%5BaccountId%5D/preview/page.tsx) · [Migração de auditoria da prévia](supabase/migrations/20260923150000_platform_support_account_preview.sql)

## 4 Operação 360 e agentes

**Rotina diária.** Em **Admin Global → Operação 360**, comece pela fila única e pelo resumo diário. A fila reúne espera por atendimento humano, oportunidades paradas ou com previsão vencida, problemas de conexão de WhatsApp e falhas de envio agendado. Use os links para abrir a conversa, a oportunidade ou a área correspondente na empresa correta. O resumo mostra novos contatos, conversas com atividade, novas oportunidades e falhas em envios agendados. Cards e métricas por empresa abrem detalhes dos registros. Leia a cobertura de empresas com dados antes de interpretar um total. O recorte diário segue `America/Fortaleza`. [Central](https://dominacrm.vercel.app/admin/operacao-360) · [Leitura e métricas](src/lib/platform/operation-360-server.ts)

**Carteira.** A consulta usa `managed_service_contracts` e inclui explicitamente a Fábrica de Mentores. A Fábrica usa a conta principal. A Moving tem conta própria e funil Moving Black, com Novo contato, Em conversa, Convite apresentado e Adesão confirmada. No registro de onboarding, o pareamento e a configuração da IA da Moving ainda dependiam de validação. Use o cadastro de contratos e a tela de WhatsApp para conferir a carteira, o canal e o agente atuais antes de trabalhar em outra empresa. [Operação Moving](docs/moving-operacao-gerenciada.md)

**Fabi e Sergipe Summit.** Essa operação concentra entrada de mensagens, qualificação, encaminhamento humano, retomadas e lembretes. Avalie pedido de humano, motivo da pausa, fila de saída e entrega ao WhatsApp em conjunto. O CRM mantém estado de conversa e o Mirror também verifica a pausa na hora de enviar. A migração local `20261127145324_fabi_handoff_whatsapp_alerts.sql` registra a implementação de alertas por WhatsApp no encaminhamento. A aplicação em produção e a entrega de uma notificação real precisam de confirmação. [Operação SS27](docs/ss27-sales-operation.md) · [Tratamento de pausa e retomada](docs/fabi-demora-envio-2026-10-28.md) · [Alertas de encaminhamento](supabase/migrations/20261127145324_fabi_handoff_whatsapp_alerts.sql)

**Sinais para evoluir.** O painel começa com fatos verificáveis do CRM. Intenção de compra, objeção, promessa de retorno, qualidade da resposta e oportunidade de retomada exigem interpretação da conversa e confirmação humana. Se entrarem na fila, mostre a evidência, o motivo da prioridade e a ação sugerida. Mantenha o envio sob a política de autonomia da empresa.

## 5 Arquitetura e ambientes

| Componente | Onde roda | Responsabilidade |
| --- | --- | --- |
| Aplicação web | Vercel, `dominacrm`, equipe `omaestrodaias-projects` | Next.js App Router, telas, APIs, webhooks e relatórios. |
| Aplicação de homologação | Vercel, `domina-crm-homologacao` | Testes separados da publicação oficial. O checkout local estava vinculado a este projeto. |
| Banco de produção | Supabase `fabricadementores`, ref `vjzoxwufoaubofcdkauh` | Postgres, autenticação, RLS, Realtime, Storage e filas persistentes. Referência operacional documentada. |
| Banco de homologação | Supabase `DOMINA CRM Homologacao`, ref `ovrgampkdffguhkwqgym` | Ambiente confirmado ativo. Use contas fictícias para comparar Base e Avançado. |
| DOMINA Mirror | VPS Hostinger, `/opt/domina-mirror` | Processo Node persistente com Baileys, sessões WhatsApp e processamento de entrada e saída. Último destino confirmado na documentação operacional. |
| Processos auxiliares | `workers/domina-jobs` e `workers/event-sales-inbound` | Filas de tarefas, integrações e processamento do evento. Confirme o executor de cada operação e o papel de Supabase Cron antes de intervir. |

**Stack do checkout.** Node.js ≥ 20, Next.js 16.4.6, React 19, TypeScript, Tailwind CSS 4 e Base UI. As versões efetivas para builds reproduzíveis estão em `package-lock.json`. O README da raiz conserva a base upstream wacrm. Use este handoff e os runbooks DOMINA para os destinos operacionais. [Dependências](package.json)

**Caminho de uma mensagem.** A API oficial da Meta e o DOMINA Mirror são integrações distintas. No Mirror, o worker identifica a conexão, processa a entrada e alimenta o CRM. Envios do CRM entram na fila persistente e são consumidos pela sessão do canal. A conversa, a oportunidade, o agendamento e o job têm responsabilidades distintas. Para uma falha, siga **empresa → canal → conversa → evento ou job → confirmação do provedor**.

**Dados e serviços.** `src/app/api` concentra integrações e APIs. `src/lib` reúne regras de domínio. `supabase/migrations` guarda evolução de schema, políticas e RPCs. `vercel.json` registra a chamada periódica do relatório de qualidade de leads. A autenticação de integrações e os tokens permanecem nos ambientes autorizados. [Deploy web](scripts/deploy-vercel-production.ps1) · [Operação do Mirror](infra/hostinger-mirror/README.md) · [API pública e escopos](docs/public-api.md)

## 6 Desenvolvimento publicação e recuperação

**Preparação local.** Use uma cópia isolada com `npm ci` e `npm run dev`. Comece por `.env.local.example` e obtenha credenciais de homologação pelos canais autorizados. Este checkout tem `.env.local` apontando para produção e o vínculo da CLI Supabase apontando para homologação. Confirme o destino de cada comando. Leia o `AGENTS.md` e a documentação da versão do Next.js em `node_modules/next/dist/docs/` antes de alterar código.

**Testes.** Rode `npm run typecheck`, `npm run lint`, `npm test` e `npm run build` de acordo com a entrega. Use `npm run test:e2e`, com dados fictícios e contas separadas, para os fluxos tocados. Em mudanças de acesso, valide Base, Avançado e Admin Global, inclusive negativa por API. Em alterações de WhatsApp, valide o caminho real de um envio de teste num canal autorizado.

**Publicação web.** O script `scripts/deploy-vercel-production.ps1` usa o vínculo de produção e cria uma cópia, com opção `-StageOnly` para preparar o build antes da troca do domínio. Ele também inclui arquivos locais que não estão no Git, salvo exclusões próprias. Para este checkout, monte a entrega a partir de uma fonte conhecida e confira o manifesto. Guarde o identificador do release anterior e verifique o vínculo do domínio, o login e o fluxo autenticado depois da promoção. Se precisar voltar, confira a compatibilidade da versão anterior com o schema e os workers ativos.

**Migrações e workers.** Confirme o ref do projeto, a migração registrada, o impacto de RLS e o caminho de recuperação antes da execução. O app web e o worker têm publicações independentes. A documentação da VPS registra a migração do Mirror para a Hostinger. Use o runbook da VPS para atualizar o serviço, confira o volume persistente e mantenha um único consumidor por sessão de WhatsApp. [Script Vercel](scripts/deploy-vercel-production.ps1) · [Runbook da VPS](infra/hostinger-mirror/README.md)

**Backup.** O runbook registra backup criptografado diário do Mirror no bucket privado `domina-mirror-backups` e um ensaio histórico de leitura e descriptografia. Confirme a última execução e a capacidade de abrir a cópia em área isolada antes de usar o backup em recuperação. Para Postgres, confira retenção, última cópia e procedimento de restauração no painel Supabase. Preserve mídia privada, contatos, mensagens, sessões do WhatsApp e credenciais em todos os processos de transferência. [Backup e restauração do Mirror](infra/hostinger-mirror/README.md)

## 7 Diagnóstico e ordem de retomada

| Sintoma | Primeira verificação | Evidência de resolução |
| --- | --- | --- |
| Empresa errada ou dados faltando | Conta ativa, papel, sessão, canal e filtros. | Conta autorizada vê seus registros. Conta comum de outra empresa tem acesso negado. |
| Conversa sem resposta da IA | Atribuição, pausa, agente do canal, fila, erro de provedor e estado do worker. | Pausa humana respeitada, ou resposta recebida no canal de teste. |
| Agendamento não entregue | Estado do agendamento, job de saída, canal e confirmação do provedor. | Resultado terminal com causa identificada. Reenvio só após conferir entrega e idempotência. |
| Regra ou métrica divergente | Empresa, etapa, horário de corte e origem dos registros. | Fila, detalhe e consulta de origem reconciliados no mesmo recorte. |
| Cobrança ou proposta divergente | Conta Asaas, produto, pedido, evento e webhook. | Pagamento conciliado e processamento idempotente. |

**Pendências em ordem de dependência**

1. Reconstruir a referência da versão em produção e organizar os diffs do checkout por frente. Registrar commit ou manifesto e alvo de cada publicação web, banco e worker.
2. Conferir no banco de produção as migrações de sessão e de seletor global. Validar com Admin Global, uma conta gerenciada e duas contas comuns. Revisar escopo das RPCs, APIs e mídia privada.
3. Fechar a especificação do consentimento e tickets. Definir papel que pode autorizar, efeito da revogação, campos de auditoria e exceção de gerenciadas. Validar do switch até o log e a resolução do ticket.
4. Atualizar o mapa operacional dos clientes gerenciados e verificar alertas da Fabi, canal ativo, falhas e backups. Depois, priorizar sinais adicionais de IA com revisão humana.
5. Retomar os gates do Avançado por empresa, incluindo OAuth, propostas e Asaas Sandbox. Acompanhar a diferença entre condições comerciais históricas e checkout vigente.

**Registro de entregas.** Para cada release, anote data, escopo, empresa, ambiente, commit ou manifesto, migration quando houver, verificação real e caminho de retorno. Uma mudança documentada no checkout pode ter um estado diferente no banco, no worker e no app publicado.

**Histórico.** O handoff anterior foi preservado para consulta histórica. Consulte também os runbooks associados a cada módulo ao longo deste documento. [Handoff de julho de 2026](docs/handoff-historico-2026-07-29.md)
