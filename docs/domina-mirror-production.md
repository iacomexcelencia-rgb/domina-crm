# DOMINA Mirror - Hospedagem em producao

O DOMINA Mirror usa Baileys/WhatsApp Web e precisa rodar como processo Node persistente.
Ele nao deve ser hospedado em rota serverless da Vercel.

## Recomendacao

Use Railway ou Render como worker/background service com disco persistente.

Para o lancamento da Fabrica de Mentores, a opcao mais simples e:

1. App principal na Vercel: `https://dominacrm.vercel.app`.
2. Worker `DOMINA Mirror` em Railway.
3. Volume persistente montado em `/app/.mirror-sessions`.

## Docker

O worker tem Dockerfile proprio:

```text
Dockerfile.mirror
```

Comando executado:

```bash
npm run mirror:start
```

## Variaveis obrigatorias

Configure no servico do worker:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://vjzoxwufoaubofcdkauh.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-do-projeto-fabricadementores>
MIRROR_WORKER_SECRET=<mesmo-valor-configurado-na-vercel>
MIRROR_APP_URL=https://dominacrm.vercel.app
MIRROR_SESSION_STORAGE_PATH=/app/.mirror-sessions
MIRROR_POLL_INTERVAL_MS=5000
MIRROR_LOG_LEVEL=info
```

## Railway

1. Criar novo projeto.
2. Adicionar um servico a partir do repositorio do DOMINA CRM.
3. Configurar o build para usar `Dockerfile.mirror`.
4. Criar um volume persistente.
5. Montar o volume em:

```text
/app/.mirror-sessions
```

6. Configurar as variaveis obrigatorias.
7. Fazer deploy.

## Render

1. Criar `Background Worker`.
2. Usar Docker.
3. Informar `Dockerfile.mirror`.
4. Adicionar Persistent Disk.
5. Montar em:

```text
/app/.mirror-sessions
```

6. Configurar as variaveis obrigatorias.
7. Fazer deploy.

## Como validar

1. Entrar no DOMINA CRM.
2. Ir em `Configuracoes > WhatsApp`.
3. Escolher `DOMINA Mirror`.
4. Clicar em `Conectar com QR Code`.
5. O worker deve detectar a configuracao em ate `MIRROR_POLL_INTERVAL_MS`.
6. Escanear o QR Code pelo WhatsApp.
7. Confirmar status `Conectado`.
8. Enviar uma mensagem pelo celular e verificar se aparece em `Conversas`.

## Observacoes

- O modo Mirror e somente leitura nesta versao.
- O CRM nao envia mensagens pelo Baileys.
- As mensagens enviadas pelo celular aparecem no historico como `Enviada pelo WhatsApp`.
- O disco persistente e obrigatorio para nao perder a sessao apos restart/deploy.
