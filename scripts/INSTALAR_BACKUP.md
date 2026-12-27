# Backup do Supabase — como instalar numa maquina nova

Em 17/08/2026 este Mac foi configurado do zero e o backup semanal ficou para
tras: o script e o agendamento moravam so na maquina antiga, nao no git. Por
isso o banco ficou meses sem copia sem ninguem perceber. Estes tres arquivos
existem para que a proxima troca de maquina nao repita isso.

## O que esta aqui

| Arquivo | O que e |
|---|---|
| `backup_supabase.py` | o backup em si: le todas as tabelas pela API e salva um `.json.gz` por tabela |
| `com.tambaquidebanda.backupsupabase.plist` | o agendamento do macOS (roda ao logar e confere todo dia as 13:00; faz backup se o ultimo tiver 6 dias ou mais) |

## Instalar

1. A chave de servico **nao** esta no git. Crie o arquivo na maquina nova:

       printf '%s' 'COLE_A_CHAVE_AQUI' > ~/.supabase_service_key
       chmod 600 ~/.supabase_service_key

   A chave esta no painel do Supabase, em Settings > API > service_role.

2. Rode uma vez na mao para provar que funciona:

       python3 -I ~/Documents/GitHub/restaurante-financeiro/scripts/backup_supabase.py

   Deve criar uma pasta em `~/Backups-Supabase/` com ~140 arquivos.

3. Instale o agendamento:

       cp ~/Documents/GitHub/restaurante-financeiro/scripts/com.tambaquidebanda.backupsupabase.plist ~/Library/LaunchAgents/
       launchctl load ~/Library/LaunchAgents/com.tambaquidebanda.backupsupabase.plist

   Se o caminho da pasta do repositorio for outro nesta maquina, corrija o
   caminho dentro do plist antes de copiar.

## Conferir se esta vivo

    launchctl list | grep backupsupabase        # tem que aparecer
    ls -lt ~/Backups-Supabase/                  # a pasta mais nova e de quando?
    tail -20 ~/Library/Logs/backup-supabase.log # deu erro?

Se a pasta mais nova tiver mais de duas semanas, alguma coisa quebrou.

## O que este backup NAO cobre

Estrutura das tabelas, funcoes e RLS. Isso fica no backup nativo do Supabase
(painel do projeto > Database > Backups). Este aqui e so os dados.
