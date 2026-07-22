# DOMINA CRM - Handoff

Atualizado em: 16/07/2026

## Estado Atual

O DOMINA CRM foi publicado em producao para uso da Fabrica de Mentores:

- https://dominacrm.vercel.app

Deploy Vercel:

- Projeto: `dominacrm`
- Target: `production`
- Status: `Ready`
- Alias validado: `https://dominacrm.vercel.app`
- Deploy inspecionado: `dpl_95Gf266bGt4LjMvTjzfkb7b86jQE`

Rotas validadas em producao:

- `/login`: `200`
- `/signup`: `200`
- `/forgot-password`: `200`
- `/dashboard`, `/contacts`, `/pipelines`, `/radar`, `/settings`: `307` sem sessao, redirecionando corretamente para login.
- `/api/invitations/test-invalid-token/peek`: `200 {"ok":false,"reason":"not_found"}`, confirmando acesso ao Supabase em runtime.
- `/api/automations`: `401` sem sessao, confirmando API protegida.

Validacao executada:

- `npm run typecheck` passou com sucesso.
- `npm run test` passou com sucesso: 60 arquivos, 597 testes.
- `npm run lint` passou sem erros; restam avisos antigos nao bloqueantes em arquivos fora desta entrega.
- `npm run build` passou com sucesso.
- Build de producao da Vercel passou com sucesso.

Observacao: o projeto ja possui muitas alteracoes locais de entregas anteriores. Esta atualizacao documenta WhatsApp multi-provedor, DOMINA Mirror, integracao entre conversa/contato/funil e a nova identidade visual oficial do DOMINA CRM.

## Producao E Vercel

Variaveis configuradas em producao na Vercel:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ENCRYPTION_KEY`
- `META_APP_SECRET`
- `NEXT_PUBLIC_SITE_URL=https://dominacrm.vercel.app`
- `ALLOWED_INVITE_HOSTS=dominacrm.vercel.app`
- `GOOGLE_MAPS_API_KEY`
- `MIRROR_WORKER_SECRET`

Convites:

- A API de convites usa `NEXT_PUBLIC_SITE_URL` como prioridade maxima.
- Em producao, links gerados devem sair como `https://dominacrm.vercel.app/join/<token>`.
- `ALLOWED_INVITE_HOSTS` restringe hosts de convite ao dominio oficial.

Importante:

- O app principal esta na Vercel.
- O DOMINA Mirror/Baileys nao deve rodar dentro da Vercel, pois precisa de processo Node persistente.
- Para o Mirror em producao, hospedar `npm run mirror:start` em Railway, Render, Fly.io, VPS ou Docker com disco persistente.
- Foi adicionado `Dockerfile.mirror` para empacotar somente o worker DOMINA Mirror.
- Foi adicionado `docs/domina-mirror-production.md` com passo a passo de Railway/Render, variaveis e volume persistente.
- Caminho recomendado do volume persistente: `/app/.mirror-sessions`.

## Modulos Em Breve

Para o lancamento inicial, estes modulos ficam bloqueados para clientes e liberados apenas para `platform_admins` ativos:

- Campanhas
- Automacoes
- Fluxos
- Agentes IA

Implementacao:

- Navegacao mostra selo `Em breve` para usuarios comuns.
- Paginas desses modulos exibem uma tela profissional de disponibilidade futura.
- Atalhos operacionais no painel foram removidos para usuarios que nao sao admin global.
- APIs internas sensiveis foram bloqueadas por middleware para usuarios comuns:
  - `/api/ai`
  - `/api/automations`
  - `/api/flows`
  - `/api/whatsapp/broadcast`
- API publica de campanhas `/api/v1/broadcasts` tambem exige que a chave tenha sido criada por um admin global ativo.

## Identidade Visual Oficial DOMINA

Foi implementada uma revisao visual baseada exclusivamente na logomarca oficial:

- Paleta institucional: azul-marinho, azul eletrico, dourado e branco-gelo.
- O modo claro institucional agora e o padrao global.
- O modo escuro continua disponivel como preferencia opcional.
- Os temas alternativos violeta, verde, cobalto, ambar e rosa foram removidos da interface e do catalogo ativo.
- `data-theme` fica fixado em `domina`; `data-mode` continua aceitando `light` e `dark`.
- Uma migracao versionada no `localStorage` aplica o modo claro uma unica vez aos navegadores existentes.
- Depois da migracao, a escolha manual do usuario volta a ser preservada normalmente.
- A logomarca DOMINA usa o PNG oficial transparente, sem placa, quadrado, borda ou fundo branco artificial.
- No sidebar, o cabecalho da marca possui 80px e enquadra o lockup completo: simbolo, `DOMINA`, `CRM` e filetes dourados, sem recorte ou distorcao.
- Login, cadastro, recuperacao de senha, convite e barra lateral usam o novo tratamento de marca.
- Os logos da Fabrica de Mentores e Excelencia ficam em uma faixa azul-marinho discreta e legivel nas telas de acesso.
- A pagina `Configuracoes > Aparencia` oferece somente `Claro institucional` e `Escuro institucional`.
- A cor do navegador foi ajustada para acompanhar superfices claras e escuras.

Arquivos centrais da identidade:

- `src/app/globals.css`: tokens de superficies, textos, bordas, azul e dourado.
- `src/lib/themes.ts`: tema DOMINA unico, modo claro padrao e versao da migracao visual.
- `src/app/layout.tsx`: inicializacao sem flash, migracao e cor do navegador.
- `src/components/brand/brand-lockup.tsx`: marca transparente e faixa de parceiros.
- `src/components/layout/sidebar.tsx`: logomarca transparente na navegacao.
- `src/components/settings/appearance-panel.tsx`: seletor claro/escuro institucional.
- `src/app/(auth)/login/page.tsx`
- `src/app/(auth)/signup/page.tsx`
- `src/app/(auth)/forgot-password/page.tsx`

Validacao visual realizada:

- `/login`, `/signup` e `/forgot-password` carregaram com a marca DOMINA.
- Tema ativo confirmado como `domina` e modo inicial como `light`.
- Nenhum erro do Next foi exibido.
- Nenhum estouro horizontal foi detectado nas telas de acesso.

## WhatsApp Multi-Provedor

Foi implementada a arquitetura com quatro opcoes de conexao:

- API oficial Meta: conexao principal, recomendada para operacao formal, templates oficiais e campanhas.
- Evolution API: alternativa por QR Code para atendimento 1:1, IA, follow-up e automacoes leves.
- Z-API: alternativa por QR Code para atendimento 1:1, IA, follow-up e automacoes leves.
- DOMINA Mirror: espelhamento sem API externa usando Baileys/WhatsApp Web, somente leitura nesta primeira versao.

Regras de produto:

- A mesma caixa de entrada, contatos, conversas, IA, fluxos e automacoes continuam sendo usados.
- O provedor ativo muda apenas o transporte de envio/recebimento.
- Campanhas em massa e templates oficiais ficam bloqueados para Evolution e Z-API.
- No DOMINA Mirror, envio pelo CRM, campanhas, templates, auto-resposta da IA e fluxos que enviam mensagem ficam bloqueados.
- No DOMINA Mirror, mensagens recebidas e mensagens enviadas pelo telefone aparecem na conversa; contatos, tags, notas e funis continuam liberados.
- DOMINA Mirror foi validado localmente com QR Code e mensagem real enviada pelo celular: a mensagem chegou no Inbox e o contato foi criado/atualizado em Contatos.
- Evolution e Z-API nao sao hospedados pelo DOMINA nesta versao; o CRM conecta em instancias externas.
- DOMINA Mirror exige um worker Node persistente separado do Next/Vercel serverless.

## Conversas, Contatos e Funis

Fluxo atual validado:

- Mensagens recebidas pelo DOMINA Mirror criam conversa e contato automaticamente.
- A lateral da conversa permite adicionar notas e visualizar etiquetas/negocios ativos.
- A lateral da conversa agora tem o botao `Lancar no funil`.
- Ao clicar em `Lancar no funil`, o usuario escolhe funil, etapa e valor estimado, e o contato vira uma oportunidade.
- A oportunidade criada pela lateral da conversa herda automaticamente o responsavel atribuido na conversa.
- O formulario tradicional de negocio tambem preenche automaticamente o responsavel quando o contato selecionado ja tem uma conversa atribuida.
- Durante a validacao final, os dois fluxos de abertura/atribuicao foram ajustados para nao atualizar estado de forma sincrona dentro de efeitos React; o comportamento funcional foi preservado.

Detalhe tecnico:

- `conversations.assigned_agent_id` guarda o `auth.users.id` do responsavel pela conversa.
- `deals.assigned_to` referencia `profiles.id`.
- Por isso, antes de criar a oportunidade, o app resolve o `profiles.id` correspondente ao `assigned_agent_id` da conversa mais recente do contato.

## Arquivos Principais Alterados/Criados

Interface:

- `src/components/settings/whatsapp-config.tsx`
- `src/components/brand/brand-lockup.tsx`
- `src/components/settings/appearance-panel.tsx`
- `src/components/layout/sidebar.tsx`

Tema e inicializacao visual:

- `src/app/globals.css`
- `src/lib/themes.ts`
- `src/app/layout.tsx`

Rotas internas:

- `src/app/api/whatsapp/providers/route.ts`
- `src/app/api/whatsapp/providers/connect/route.ts`
- `src/app/api/whatsapp/providers/status/route.ts`
- `src/app/api/whatsapp/providers/disconnect/route.ts`
- `src/app/api/whatsapp/webhook/[provider]/route.ts`
- `src/app/api/whatsapp/mirror/events/route.ts`

Camada de provedores:

- `src/lib/whatsapp/providers/types.ts`
- `src/lib/whatsapp/providers/index.ts`
- `src/lib/whatsapp/providers/evolution.ts`
- `src/lib/whatsapp/providers/zapi.ts`
- `src/lib/whatsapp/providers/baileys.ts`

Entrada normalizada:

- `src/lib/whatsapp/inbound.ts`

Envio e regras:

- `src/lib/whatsapp/send-message.ts`
- `src/lib/automations/meta-send.ts`
- `src/lib/flows/meta-send.ts`
- `src/lib/whatsapp/broadcast-core.ts`
- `src/app/api/whatsapp/broadcast/route.ts`
- `src/app/api/whatsapp/config/route.ts`
- `src/types/index.ts`
- `src/lib/webhooks/events.ts`

Banco:

- `supabase/migrations/20260711142000_whatsapp_multi_provider.sql`
- `supabase/migrations/20260711165000_baileys_mirror_provider.sql`

Worker:

- `workers/whatsapp-mirror/index.mts`
- scripts `npm run mirror:dev` e `npm run mirror:start`

## Banco de Dados

Migration criada:

- `20260711142000_whatsapp_multi_provider.sql`
- `20260711165000_baileys_mirror_provider.sql`

Elas estendem `whatsapp_config` para suportar:

- `provider`: `meta`, `evolution`, `zapi`, `baileys`
- `provider_mode`: `full` ou `mirror`
- `provider_status`
- URL/base da API
- instancia/id/nome
- tokens criptografados
- QR Code atual
- token e URL de webhook
- capacidades do provedor
- indices para status, provider e webhook token
- metadados de mensagem em `messages`: `provider`, `provider_direction`, `provider_payload`

Direcoes de mensagem:

- `customer_inbound`: cliente enviou mensagem.
- `phone_outbound`: mensagem enviada pelo celular/WhatsApp Web e espelhada no CRM.
- `crm_outbound`: mensagem enviada pelo CRM.

Status em producao:

- Projeto Supabase validado: `fabricadementores` (`vjzoxwufoaubofcdkauh`).
- Historico remoto confirmou billing e Radar ja aplicados.
- Schema remoto validado com suporte a `provider = 'baileys'` e `provider_mode = 'mirror'`.
- Migrations `20260711142000` e `20260711165000` foram registradas no historico remoto apos verificacao de schema.
- O endpoint publico de convite em producao acessou o Supabase corretamente.

Variaveis do DOMINA Mirror:

```bash
MIRROR_WORKER_SECRET=generate-a-long-random-string
MIRROR_SESSION_STORAGE_PATH=.mirror-sessions
MIRROR_APP_URL=http://localhost:3002
MIRROR_POLL_INTERVAL_MS=5000
```

O worker tambem usa:

```bash
NEXT_PUBLIC_SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

## Como Testar

1. Abrir:

```text
http://localhost:3002/settings
```

2. Entrar em:

```text
Configuracoes > WhatsApp
```

3. Testar Meta:

- Aba `Oficial Meta`
- Preencher credenciais
- Salvar
- Testar conexao

4. Testar Evolution:

- Aba `Evolution`
- Informar URL/base da Evolution
- Informar nome da instancia
- Informar `apikey`
- Salvar provedor
- Clicar em `Conectar com QR Code`
- Ler QR no WhatsApp
- Consultar status

5. Testar Z-API:

- Aba `Z-API`
- Informar URL/base
- Informar ID da instancia
- Informar token da instancia
- Informar Client-Token
- Salvar provedor
- Clicar em `Conectar com QR Code`
- Ler QR no WhatsApp
- Consultar status

6. Testar DOMINA Mirror:

- Aba `DOMINA Mirror`
- Clicar em `Ativar espelhamento`
- Rodar o worker em outro terminal:

```bash
npm run mirror:dev
```

- Clicar em `Conectar com QR Code`
- Ler o QR pelo WhatsApp em `Aparelhos conectados`
- Receber mensagem e confirmar criacao de contato/conversa
- Enviar resposta pelo celular e confirmar badge `Enviada pelo WhatsApp`
- Tentar enviar pelo CRM e confirmar bloqueio de somente leitura
- Atribuir a conversa a um responsavel, clicar em `Lancar no funil`, criar a oportunidade e confirmar que o responsavel foi herdado no card do funil.

## Endpoints Implementados

Configuracao:

- `GET /api/whatsapp/providers`
- `POST /api/whatsapp/providers`

QR/status:

- `POST /api/whatsapp/providers/connect`
- `GET /api/whatsapp/providers/status`
- `POST /api/whatsapp/providers/disconnect`

Webhooks:

- `POST /api/whatsapp/webhook/evolution?token=...`
- `POST /api/whatsapp/webhook/zapi?token=...`
- `POST /api/whatsapp/mirror/events` protegido por `MIRROR_WORKER_SECRET`

Meta continua em:

- `GET/POST/DELETE /api/whatsapp/config`
- `GET/POST /api/whatsapp/webhook`

## Desempenho Local E Navegacao

- O indicador `Compiling / Rendering` do Next foi desativado no ambiente de desenvolvimento. Erros reais e overlays continuam visiveis.
- O indicador era exclusivo do `next dev`; ele nao aparece no build de producao.
- As rotas principais agora sao preparadas sequencialmente em segundo plano depois do login, somente no desenvolvimento. Isso reduz a espera na primeira troca entre modulos sem afetar a producao.
- O middleware passou a validar a sessao com `getClaims()` e a carregar perfil + assinatura em uma unica consulta relacional.
- Antes da otimizacao, a primeira compilacao local de algumas paginas levou de 16 a 29 segundos. Na verificacao posterior, Fluxos abriu em cerca de 1,4 s na primeira visita e Contatos em cerca de 0,6 s.
- O repositorio continua dentro do OneDrive. A sincronizacao pode aumentar o tempo de leitura e escrita do cache do Next; para desenvolvimento ainda mais rapido, a melhoria estrutural futura e mover uma copia de trabalho para uma pasta local fora do OneDrive.

## Correcao De Telefones No DOMINA Mirror

- O Baileys pode identificar conversas diretas por um `LID` privado do WhatsApp em vez do telefone. O worker antigo removia apenas o sufixo `@lid` e acabava cadastrando esse codigo como telefone.
- O worker agora prioriza o JID alternativo com telefone e, quando ele nao existe no evento, consulta a tabela persistida `LID -> telefone` do proprio Baileys.
- Um `LID` sem mapeamento deixou de ser aceito como telefone; a mensagem e ignorada com log de diagnostico para evitar contaminar contatos.
- Numeros moveis brasileiros devolvidos no formato legado de oito digitos recebem o nono digito somente nas faixas moveis, sem alterar telefones fixos ou outros paises.
- Os contatos existentes de Suzy Diniz e Ale foram corrigidos no Supabase sem recriar os registros, preservando conversas, responsaveis e oportunidades vinculadas.

## Limites Conhecidos Desta Entrega

- Evolution e Z-API foram implementados contra as rotas documentadas, mas ainda nao foram validados com instancias reais.
- DOMINA Mirror foi implementado como arquitetura local/worker e ja foi validado localmente com WhatsApp real escaneando o QR.
- O envio por Evolution/Z-API foi liberado para mensagens de texto 1:1.
- O envio por Baileys/DOMINA Mirror esta propositalmente bloqueado.
- Midias, botoes/listas interativas, templates oficiais e campanhas continuam dependentes da Meta.
- O parsing de webhook das alternativas e tolerante a formatos comuns, mas pode precisar de ajuste fino depois do primeiro payload real de cada provedor.
- Em producao, DOMINA Mirror precisa rodar em Railway, Render, Fly.io, VPS, Docker ou outro servico persistente; Vercel/Next sozinho nao mantem a sessao WhatsApp Web viva.

## Proximos Passos Recomendados

1. Aplicar a migration no Supabase.
2. Configurar uma instancia real da Evolution ou Z-API.
3. Gerar QR pelo DOMINA e conectar um WhatsApp de teste.
4. Enviar uma mensagem recebida para confirmar criacao de contato, conversa e mensagem.
5. Responder pela caixa de entrada para confirmar envio pelo provedor ativo.
6. Ajustar normalizadores com base nos payloads reais recebidos.
7. Decidir onde hospedar o worker persistente em producao.
8. Depois de validar localmente, publicar no GitHub/Vercel pelo fluxo habitual.

## 22/07/2026 - Criterios De Qualidade Dos Leads

- O funil agora trata qualificacao e desqualificacao como eventos auditaveis, com criterio obrigatorio selecionado em lista suspensa.
- `Marcar como perdido` move automaticamente o negocio para a etapa `Desqualificados`, mantem o status `lost` e preserva o card visivel no funil.
- `Qualificar` move o negocio para a etapa `Qualificado`, mantendo o status aberto para continuidade comercial.
- Ao reabrir um negocio perdido, o sistema restaura a etapa anterior sempre que ela estiver registrada.
- Administradores da conta podem criar, ativar e desativar criterios em `Funis > Criterios`. Criterios padrao foram criados para todas as contas existentes e tambem serao criados para contas novas.
- `Funis > Qualidade dos leads` apresenta totais e distribuicao por criterio, permite escolher periodo e exportar CSV.
- O relatorio diario usa o dia anterior no fuso `America/Fortaleza` e esta agendado para 08:00 pelo Vercel Cron em `/api/reports/lead-quality/cron`.
- A migration `20260722180000_deal_outcome_criteria.sql` foi aplicada e auditada no Supabase de producao.
- O segredo `CRON_SECRET` foi configurado na Vercel. Para ativar a entrega diaria por e-mail ainda e necessario configurar `RESEND_API_KEY` e `LEAD_QUALITY_FROM_EMAIL` com um remetente validado no Resend e habilitar os destinatarios no modal do relatorio.
- O quadro do funil usa colunas fixas e rolagem horizontal visivel no desktop quando houver muitas etapas.
- Os botoes de status do negocio possuem dimensoes uniformes; o botao de perda foi realinhado.
- Validacao concluida: `npm run typecheck`, `npm test` (609 testes), `npm run lint` sem erros e `npm run build`.

## 22/07/2026 - Segunda Carga De Bases Da Fabrica De Mentores

- Foram processadas quatro novas origens: `5º EDIÇÃO VENDAS MARÇO 24`, `EASY CONECTE-SE 2024`, `SERGIPE SUMMIT DEZEMBRO 2024` e o relatório consolidado da primeira importação.
- O telefone normalizado continuou sendo a identidade única. Contatos repetidos não foram duplicados; receberam apenas as novas etiquetas correspondentes.
- A etapa inicial, que havia sido renomeada para `Carteira de Contados `, foi normalizada para `Base de Contatos`, preservando os 697 negócios que já estavam nela.
- A simulação encontrou 417 contatos novos e 3 contatos existentes com campos vazios que poderiam ser completados sem sobrescrever dados manuais.
- Resultado final em produção: 1.114 contatos, 1.114 negócios e 1.114 negócios na etapa `Base de Contatos`.
- Vínculos auditados das quatro etiquetas: 1.223 no total, sendo 107 da 5ª Edição, 208 do Easy, 211 do Sergipe Summit e 697 da etiqueta da importação anterior.
- Foram ignorados 43 registros sem telefone e 13 telefones estruturalmente inválidos; ambos ficaram documentados no relatório local da carga.
- O importador foi ajustado para validar que somente negócios novos entram na etapa inicial, sem exigir que oportunidades eventualmente movimentadas em reexecuções retornem para `Base de Contatos`.
- Nenhuma planilha, arquivo preparado, relatório com PII ou contato foi versionado no GitHub.
