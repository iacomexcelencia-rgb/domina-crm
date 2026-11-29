# Fabi: espera após reativação manual

## Diagnóstico

Em 28/10, a Hyngrid recebeu intervenção humana pelo WhatsApp às 15:20:00,
15:20:16 e 15:20:18 (Aracaju). Respondeu às 15:20:44. A Fabi preparou três
saídas entre 15:21:24 e 15:21:28. Elas ficaram sem identificador do provedor,
com zero tentativas contabilizadas, até a intervenção das 15:25:27 cancelar
as três com `human_takeover`. O envio manual posterior constou entregue.

O worker tinha dois controles de pausa: estado persistido em `conversations`
e um cache local `humanPeerActivity`, de 30 minutos. A rota de reativação
limpava `ai_paused_until`, mas o worker continuava esperando pelo cache.
Quando esse bloqueio ocorria depois do claim, o job voltava a `queued` e o
contador era restaurado, explicando zero tentativas mesmo após várias leituras.

A falha foi reproduzida em teste. O código que estava na VPS corresponde
exatamente à versão com essa condição. Não havia logs da janela consultada
18:18–18:26 UTC: a versão anterior não registrava esses motivos de espera.
Portanto, há confirmação do defeito e forte correspondência com o incidente,
mas não um registro histórico de cada passagem daqueles jobs pelo bloqueio.

## Correção

- Antes de enviar, o worker reconcilia a atividade local com a conversa no banco.
- Quando a intervenção já foi persistida e a pausa foi encerrada ou reativada,
  o cache antigo deixa de bloquear a próxima resposta válida.
- Eventos humanos ainda não persistidos continuam bloqueando. Uma intervenção
  que chega durante a consulta não é apagada, inclusive com o mesmo segundo
  de timestamp do provedor.
- As autorizações existentes continuam cancelando respostas antigas, contexto
  ultrapassado, opt-out e desativação. Não há reenvio de entrega incerta.
- Logs limitados a uma ocorrência por job/minuto registram motivo da espera;
  o reconhecimento pelo WhatsApp registra o tempo desde a criação do job.
  Não incluem texto da conversa ou número do cliente.

## Verificação local

- 549 testes / 56 arquivos de WhatsApp, vendas do evento e rotas: aprovados.
- TypeScript, lint direcionado e smoke de imports reais do worker: aprovados.
- PostgreSQL isolado: pausa, renovação, isolamento, contexto, retry, lease,
  idempotência, horário, cancelamento e opt-out aprovados; rollback completo.

## Destino efetivo

O Mirror está na VPS Hostinger `srv1085272.hstgr.cloud`, em
`/opt/domina-mirror`, contêiner `domina-mirror`. A aplicação web permanece
na Vercel. O projeto Railway foi excluído em 25/10; seus scripts e registros
antigos não devem ser usados como indicação do destino atual.

Apenas dois arquivos do worker fazem parte desta publicação:

- `workers/whatsapp-mirror/index.mts`, SHA-256 novo
  `353372ba30b19159a64575dcc06240ad56b238e81d1fd56ebe37c6f9e8b33776`.
- `src/lib/whatsapp/mirror-fabi-guard.ts`, SHA-256 novo
  `5c529af3e170699fd9bd34bf12a15bb5b5ba836c0e5b643908ac07ea3cc3db2e`.

Backup criptografado prévio executado pelo serviço existente às 18:48:14 UTC,
`Result=success`, `ExecMainStatus=0`. Fontes anteriores e manifesto preservados
em `/opt/domina-mirror/releases/20261028-human-resume-v2`. Imagem anterior
preservada como `domina-mirror:before-human-resume-v2`. Sessões, segredos,
Compose e dependências existentes preservados.

Instalação dos arquivos verificada por hash. Build Linux e smoke de imports
aprovados. Contêiner novo iniciado em **28/10/2026, 15:54:43 de Aracaju**,
com marcador `human-resume-v2`, zero reinícios e canal conectado com heartbeat
novo. Imagem:
`sha256:0583afe8434c7af0ebab40fae0ab2a8df2224b2001a9fa3d37e4d72718d8bd9f`.

## Teste autorizado em produção

O usuário autorizou expressamente um envio ao próprio número, o mesmo do teste
manual recente. Foi utilizado o contato Samuel T. Hipólito, final 9938,
sem enviar nada a Hyngrid ou outros leads. O teste exerceu a função real de
enfileiramento e a entrega protegida da Fabi; não simulou uma fala de cliente
nem gerou conteúdo comercial pelo LLM. Sem negócio, etapa ou follow-ups novos.

Como o próprio contato de teste estava atribuído a atendimento humano e com
IA desligada, o estado foi salvo, temporariamente reativado para esse único
envio e restaurado por comparação do estado após a confirmação. Nenhum fluxo
ativo estava vinculado ao contato. Registro da mensagem preservado para auditoria.

- Job: `08615c0a-343e-4d69-8fe9-0e3c3cf3e085`.
- Mensagem: `fdf5d723-6fab-456d-a9a9-6704e39ea3b9`.
- Entrada na fila: 15:57:22.971; confirmação persistida: 15:57:28.489.
- **5.518 ms da fila até confirmação persistida**, uma tentativa, sem erro.
- Log do worker: `Fabi outbound acknowledged by WhatsApp`, `queueAgeMs=5390`.
- Consulta real ao estado reativado confirmou que o cache antigo bloquearia
  por 30 minutos, enquanto a correção o libera. Essa consulta foi somente leitura,
  com cache de teste local; não houve modificação de memória do processo ativo.
- Nenhum erro nível error/fatal nos logs da versão nova na janela conferida.

O status observado inicialmente foi `sent`, com identificador do WhatsApp.
O usuário confirmou expressamente o recebimento no próprio WhatsApp: “Sim, chegou”.
Assim, o envio pela fila da Fabi até o aparelho foi validado neste teste.
Os 5.518 ms medem a fila até a confirmação do provedor; não medem o tempo até
a visualização no aparelho nem a latência da geração do LLM.

Uma outra falha recente observada (BONNIE) foi de destinatário não encontrado
no WhatsApp, após uma tentativa de envio; não era espera nessa fila da Fabi.
O número não foi alterado nem houve nova tentativa automática.
