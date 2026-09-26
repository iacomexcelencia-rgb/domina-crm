# DOMINA Avançado — status e pendências

Última atualização: 26 de setembro de 2026.

## Regras permanentes de segurança

- O Kleisso permanece no produto Base, sem menus, automações, consumo de IA ou processos novos.
- Recursos do Avançado continuam desligados por padrão e são ativados por empresa.
- Migrações são aditivas e todas as novas tabelas possuem `account_id`, RLS e índices próprios.
- Homologação usa dados fictícios e não utiliza o WhatsApp do Kleisso.
- O DOMINA Mirror continua dedicado ao WhatsApp; tarefas de integrações e IA usam o worker separado.
- Produção só recebe uma parte depois que o gate correspondente for aprovado.

## Etapa 0 — concluída

- Camada central de capacidades e limites por empresa.
- Histórico de ativação e desativação de recursos.
- Conta interna Avançada e conta Base isoladas.
- Worker separado do Mirror.

## Parte 1 — concluída

- Tarefas comerciais, próxima ação, histórico de negócio, fila diária, regras de score e distribuição.
- Agenda unificada e novos gatilhos de automação.

## Parte 2 — concluída, exceto provedor OpenAI

- Estrutura de fila, créditos, livro-razão, políticas de autonomia e auditoria implementada.
- A chave OpenAI gerenciada pela DOMINA e as chamadas reais permanecem adiadas por decisão do produto.

## Parte 3 — concluída

- Analytics server-side, metas, previsão, filtros e indicadores comerciais.

## Parte 4 — implementada e homologada no Google

- Google OAuth, Gmail, Calendar, agendamento público, cancelamento e reagendamento implementados.
- Fluxo público do Google homologado com dados fictícios: criação, reagendamento mantendo o mesmo vínculo externo e cancelamento.
- Outlook segue o mesmo contrato e está implementado no código, mas permanece desligado.

Pendências da Parte 4:

- Definir domínio comercial estável e controlado pela DOMINA.
- Criar cliente OAuth de produção separado do cliente de homologação.
- Publicar o aplicativo OAuth e concluir a verificação do Google antes da liberação comercial.
- Confirmar a eventual avaliação de segurança exigida pelos escopos restritos do Gmail.
- Cadastrar credenciais Microsoft e homologar Outlook somente depois da estabilização comercial do Google.
- Publicar a versão correspondente do worker no ambiente definitivo, sem usar o Railway do Mirror.
- Acompanhar a cota do projeto Supabase de homologação, que apresentou aviso de limite da organização.

## Parte 5 — em homologação

Implementado no código:

- Catálogo comercial por empresa, separado da assinatura da DOMINA.
- Produtos e serviços com preço, unidade, descrição e status ativo/pausado.
- Itens do negócio com quantidade, desconto e subtotal calculado em centavos inteiros.
- Propostas numeradas e versionadas; versões publicadas são imutáveis.
- Validade, observações, link público assinado, PDF e aceite registrado.
- Histórico de visualização, aceite e alterações da proposta.
- Conexão Asaas por empresa com credencial criptografada e webhook autenticado.
- Cobrança única ou parcelada após aceite, usando a conta Asaas da própria empresa.
- Processamento idempotente de eventos de pagamento.
- Menu, páginas e APIs protegidos pelo recurso `commercial_proposals`.

Pendências da Parte 5:

- Migração aplicada no Supabase de homologação `ovrgampkdffguhkwqgym` em 25/09/2026; falta concluir a homologação funcional com dados fictícios.
- `commercial_proposals` ativado em 26/09/2026 somente para `iacomexcelencia@gmail.com` no projeto de homologação; a consulta confirmou `advanced = true` e `feature_enabled = true` em uma única conta.
- Publicar uma versão de homologação na Vercel e validar o fluxo completo no navegador.
- Conectar uma conta Asaas Sandbox da empresa de teste; nenhuma credencial foi cadastrada até agora.
- Homologar cobrança única e parcelada com valores fictícios no Sandbox.
- Repetir o mesmo webhook e confirmar que não há duplicação de evento, cobrança ou receita.
- Validar expiração, revogação do link e tentativa de aceite duplicado.
- Executar conciliação final dos totais e registrar a evidência do gate.
- Manter fora deste ciclo: nota fiscal, estoque, comissões, repasse, assinatura eletrônica jurídica e cobrança recorrente.

## Pendências técnicas transversais

- O relatório `npm audit` de 25/09/2026 encontrou 20 alertas no conjunto atual de dependências: 1 crítico, 9 altos, 8 moderados e 2 baixos.
- O alerta crítico inclui o Next.js 16.2.6 e indica correção disponível em 16.3.6. A atualização deve ser feita numa entrega isolada, seguida de typecheck, lint, suíte completa, build e regressão dos fluxos Base/Avançado.
- Não executar `npm audit fix` automaticamente, porque ele pode alterar dependências fora do escopo e introduzir regressões.
- A biblioteca `pdf-lib` usada na Parte 5 não aparece como origem dos alertas do relatório.
- O projeto Vercel `domina-crm-homologacao` não lista variáveis próprias pela CLI. Antes do próximo deploy, cadastrar e validar as variáveis exclusivas do Supabase de homologação; não usar o `.env.local`, que aponta para outro ambiente.
- O arquivo temporário usado para investigar as variáveis protegidas foi removido após a verificação.

## Parte 6 — não iniciada

- Omnichannel: Instagram, formulário/webchat, Messenger, transcrição e evolução do Inbox.

## Gate para concluir a Parte 5

- Totais determinísticos e conciliados com os itens do negócio.
- Versões antigas permanecem imutáveis após novas publicações.
- Webhook repetido não duplica cobrança nem receita.
- Credenciais e dados do Asaas permanecem isolados por empresa.
- Conta Base recebe bloqueio no servidor e não exibe o módulo.
