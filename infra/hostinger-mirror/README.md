# DOMINA Mirror na VPS Hostinger

O CRM continua na Vercel; apenas o worker persistente do DOMINA Mirror foi
transferido da Railway para a VPS. Este Compose não publica portas e não altera
os contêineres existentes de n8n, Traefik ou Evolution.

## Instalação ativa

- Diretório: `/opt/domina-mirror`
- Projeto/contêiner Docker: `domina-mirror`
- Código da versão implantada: `current/` (migrado da Railway, atualizado na VPS)
- Sessões WhatsApp e outboxes: `sessions/` (montadas em `/app/.mirror-sessions`)
- Variáveis do serviço: `secrets/worker.env` (somente root, modo 600)
- Processo: `npm run mirror:start`, com reinício automático `unless-stopped`

Última atualização verificada: **28/10/2026, 15:54:43 de Aracaju**,
marcador `fabiDelivery: human-resume-v2`. Corrige a pausa local que permanecia
após reativação manual da Fabi. Histórico, hashes, backup e teste de envio em
`docs/fabi-demora-envio-2026-10-28.md`. Os scripts antigos de deploy Railway
não representam o destino ativo.

Não inclua `worker.env`, arquivos de `sessions/`, arquivos `.tgz` de migração ou
chaves SSH em Git, tickets ou logs. O worker usa o mesmo segredo de integração
do CRM na Vercel; não é preciso trocar a URL pública do DOMINA nem criar porta
de entrada na VPS.

## Operação

Na VPS, use `cd /opt/domina-mirror` antes dos comandos:

```sh
docker compose ps
docker logs --tail 100 domina-mirror
docker compose restart mirror
docker compose stop mirror
docker compose up -d --no-build mirror
```

Ao atualizar o código, faça cópia verificável de `sessions/` antes de substituir
`current/`. Construa a nova imagem com `docker compose build mirror`; mantenha
somente um worker ativo para a mesma conta do WhatsApp. Após iniciar, confira
`docker compose ps`, reinícios, logs, o status do canal em Configurações →
WhatsApp e uma mensagem real recebida/respondida. Não use a execução do
contêiner como prova única de funcionamento.

## Recuperação

O projeto antigo `DOMINA Mirror` da Railway foi excluído em 25/10/2026 e não é
mais uma rota de reversão. A Railway mantém uma janela de recuperação de 48
horas antes da exclusão definitiva; não reative o worker de lá enquanto a VPS
estiver executando, para não criar duas sessões simultâneas.

Em 25/10/2026, a Hostinger criou um snapshot da VPS **após** a migração. Ele
expira em 26/10/2026. Restaurá-lo reverte **toda a VPS**, inclusive os outros
projetos, ao horário do snapshot; confirme o impacto antes dessa operação. O
backup automático está configurado semanalmente, mas a última cópia exibida
em 25/10/2026 era de 19/09/2026 e, portanto, não contém o Mirror migrado.

Para uma falha só do contêiner, prefira diagnosticar logs e reiniciar o serviço
sem restaurar a VPS inteira. Se as sessões forem perdidas, recupere uma cópia
atual de `sessions/` ou reconecte os WhatsApps por QR Code. Depois verifique
uma mensagem real recebida e respondida.

## Cópias e segurança

O diretório `sessions/` e `secrets/worker.env` contêm credenciais e dados
operacionais sensíveis. Desde 25/10/2026, o timer
`domina-mirror-backup.timer` executa diariamente às **03:15 de Fortaleza**.
Ele copia `sessions/`, `current/`, `secrets/` e `compose.yaml` sem parar o
contêiner, valida os arquivos JSON, gera um arquivo CMS/AES-256 criptografado,
envia para o bucket **privado** `domina-mirror-backups` do projeto Supabase
`fabricadementores` e compara o SHA-256 de uma leitura autenticada. Mantém os
14 arquivos mais recentes com nome exato de backup. Uma falha de cópia, envio
ou leitura deixa o serviço em erro; ela não reinicia nem altera o Mirror.

O certificado público está em
`/var/lib/domina-mirror-backup/mirror-backup-cert.pem`. A chave privada de
restauração fica **somente** em
`C:\Users\Suzy_\OneDrive\Desktop\DOMINA CRM\.recovery\keys\mirror-backup-private.pem`,
fora do Git e com ACL restrita ao usuário e ao sistema. Sem essa chave não é
possível abrir as cópias do Supabase. A chave não está na VPS nem no Supabase.
Proteja o acesso ao OneDrive e mantenha uma segunda cópia segura da chave,
separada do armazenamento dos backups.

O primeiro backup, `mirror-20261025T162132Z.p7m`, foi lido do bucket e
descriptografado em uma pasta temporária fora da VPS. O teste extraiu 5.294
arquivos JSON de sessão, `secrets/worker.env` e `compose.yaml`, sem restaurar
nada sobre o serviço ativo. As cópias contêm o estado no instante da captura,
não mensagens posteriores.

Para verificar a rotina na VPS:

```sh
systemctl list-timers --all domina-mirror-backup.timer
systemctl status domina-mirror-backup.service
journalctl -u domina-mirror-backup.service -n 30 --no-pager
```

Para restaurar, baixe um `.p7m` do bucket privado para uma máquina segura,
descriptografe **em pasta temporária isolada** com OpenSSL CMS, confira
`sessions/`, `secrets/worker.env` e `compose.yaml`, e só então planeje a troca.
Antes de substituir as sessões ativas, pare o contêiner e faça uma cópia do
estado atual; nunca execute dois workers com a mesma sessão. Exemplo de
descriptografia em uma máquina com a chave privada:

```sh
openssl cms -decrypt -binary -inform DER -in mirror-AAAA.p7m \
  -inkey mirror-backup-private.pem -recip mirror-backup-cert.pem \
  -out restore.tar.gz
tar -tzf restore.tar.gz | head
```

Não inclua a chave privada ou arquivos descriptografados em tickets, logs ou
Git. O Supabase Free tem limites de armazenamento e de tamanho por arquivo;
se o backup ultrapassar o limite configurado, o serviço falha sem apagar as
cópias anteriores. Monitore falhas do timer e mantenha o acesso administrativo
restrito. A chave SSH de instalação é temporária e deve ser removida após a
validação.
