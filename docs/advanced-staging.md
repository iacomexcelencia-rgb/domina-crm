# Homologação isolada do DOMINA Avançado

Este ambiente não pode compartilhar banco, WhatsApp ou sessões do Mirror com
produção.

## Recursos separados

- Um projeto Supabase exclusivo, preenchido apenas com empresas e contatos
  fictícios.
- Um preview Vercel ligado exclusivamente ao Supabase de homologação.
- Um serviço `domina-jobs` próprio quando os primeiros jobs forem liberados.
- Nenhum serviço `domina-mirror` e nenhum volume de sessões do WhatsApp.

## Variáveis obrigatórias do preview

```text
DOMINA_ENVIRONMENT=staging
NEXT_PUBLIC_SUPABASE_URL=<supabase-de-homologacao>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-de-homologacao>
SUPABASE_SERVICE_ROLE_KEY=<service-role-de-homologacao>
MIRROR_WORKER_ENABLED=false
DOMINA_JOBS_WORKER_ENABLED=false
```

O worker de jobs só deve ser ligado quando o banco de homologação estiver com a
migração da Etapa 0 aplicada. O Mirror deve permanecer ausente e desligado.

## Ordem de criação

1. Criar o Supabase separado e aplicar todas as migrations.
2. Criar duas empresas fictícias: uma Base e uma interna Avançada.
3. Criar o preview Vercel com as variáveis acima.
4. Confirmar que não existem configurações, sessões ou webhooks do WhatsApp de
   produção no banco de homologação.
5. Ativar `advanced` e os quatro recursos já prontos somente na empresa interna.
6. Executar os testes de navegação Base e Avançado antes de qualquer rollout.

## Evidências do gate

- A empresa Base recebe `403 account_feature_disabled` nas APIs avançadas.
- A empresa Base não vê Campanhas, Automações, Fluxos ou Agentes no menu.
- A empresa interna vê somente os recursos explicitamente ligados.
- A tabela `account_capability_events` registra ator, horário, valor anterior,
  valor novo e motivo.
- `background_jobs` está vazio até uma parte futura criar produtores.
- Nenhum processo `domina-mirror` existe no ambiente de homologação.
