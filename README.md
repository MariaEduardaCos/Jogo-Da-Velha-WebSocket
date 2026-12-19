# Jogo da Velha Multiplayer em Tempo Real

Aplicação web multiplayer de jogo da velha com salas públicas e privadas, partida rápida, chat, revanche e reconexão. O servidor Node.js mantém o estado autoritativo da partida e sincroniza os dois jogadores por WebSocket.

> **Estado atual:** projeto executável localmente. Ainda não há uma demonstração pública hospedada.

## O desafio

Um jogo simples na interface exige decisões menos triviais no servidor:

- impedir jogadas fora do turno, em células ocupadas ou fora da sala;
- sincronizar tabuleiro, placar, chat e fim de partida entre conexões independentes;
- diferenciar o limite de **15 segundos por turno** da tolerância de **30 segundos para reconexão**;
- permitir contas diferentes em abas do mesmo navegador sem uma sessão sobrescrever a outra;
- persistir usuários, salas, partidas, jogadas e mensagens sem transformar o protótipo em uma infraestrutura complexa.

## Funcionalidades

- Cadastro, login e acesso como visitante.
- Partida rápida em sala pública.
- Criação de sala privada com código de seis caracteres para contas cadastradas.
- Entrada em sala por código.
- Regras, turnos e resultado validados no servidor.
- Cronômetro de turno: ao expirar, nenhuma célula é marcada e a vez passa ao adversário.
- Pausa durante desconexão e retomada dentro da tolerância de 30 segundos.
- Vitória por W.O. quando o jogador não retorna dentro da tolerância.
- Chat restrito aos participantes da sala.
- Revanche na mesma sala, com troca dos símbolos entre os jogadores.
- Placar da sessão e histórico básico persistido em SQLite.
- Endpoint `/health` com quantidade de salas e estatísticas de processamento das jogadas.

## Arquitetura

```text
Navegador (HTML, CSS e JavaScript)
        │
        ├── HTTP: autenticação, arquivos estáticos e /health
        │
        └── WebSocket /tictactoe: salas, jogadas, chat e reconexão
                        │
                        ▼
              Express + ws (server.js)
                        │
              ┌─────────┴─────────┐
              ▼                   ▼
       RoomManager           SQLite
  estado e regras em     usuários, sessões,
       memória           salas e partidas
```

### Componentes

- `server.js` — servidor HTTP, rotas de autenticação, upgrade explícito para WebSocket e tradução das mensagens do protocolo.
- `src/roomManager.js` — ciclo de vida das salas, turnos, temporizadores, reconexão, revanche e chat.
- `src/game.js` — avaliação pura do tabuleiro: vitória, empate ou partida em andamento.
- `src/database.js` — esquema e operações SQLite com `better-sqlite3`.
- `public/` — telas de login, lobby, espera, arena e fim de jogo.

## Decisões técnicas

### Servidor autoritativo

O navegador envia intenções, como `MOVE` com a posição desejada. O servidor confirma identidade, sala, turno, estado da partida e ocupação da célula antes de alterar o tabuleiro. Isso evita que um cliente modificado decida sozinho o resultado.

### Sessões independentes por aba

A autenticação e a sessão da partida ficam em `sessionStorage`, não em `localStorage`. Assim, duas abas do mesmo navegador podem usar contas diferentes sem compartilhar ou substituir a sessão uma da outra. Cada conexão WebSocket também é autenticada separadamente.

### Dois temporizadores com significados diferentes

- **Turno:** 15 segundos. Se o tempo acabar, a vez muda e um novo ciclo começa.
- **Reconexão:** 30 segundos após a desconexão. A partida fica pausada; se o jogador voltar, o turno recomeça com 15 segundos. Se não voltar, o adversário vence por W.O.

Separar esses prazos evita punir uma queda breve de conexão como se fosse apenas demora para jogar.

### Persistência proporcional ao escopo

SQLite registra jogadores, sessões de autenticação, salas, partidas, jogadas e mensagens. As salas ativas e seus temporizadores permanecem em memória, uma escolha adequada para uma instância única e para o escopo atual. Senhas são derivadas com `scrypt`; tokens de autenticação são armazenados como hash SHA-256.

## Protocolo WebSocket

Endpoint:

```text
ws://localhost:8080/tictactoe
```

Mensagens principais enviadas pelo cliente:

| Tipo | Finalidade |
| --- | --- |
| `AUTH` | Autenticar a conexão |
| `CREATE_ROOM` | Criar sala privada |
| `QUICK_MATCH` | Entrar em sala pública aberta ou criar uma |
| `JOIN_ROOM` | Entrar usando o código da sala |
| `MOVE` | Solicitar uma jogada |
| `CHAT` | Enviar mensagem para a sala |
| `RESUME_SESSION` | Retomar a sessão do jogador após reconectar |
| `NEW_GAME` / `ACCEPT_NEW_GAME` | Solicitar e aceitar revanche |
| `LEAVE_ROOM` | Sair da sala |

O servidor responde com eventos como `ROOM_JOINED`, `MATCH_STARTED`, `BOARD_UPDATE`, `GAME_OVER`, `CHAT_MESSAGE`, `PLAYER_DISCONNECTED` e `SESSION_RESUMED`.

## Como executar

Requisitos:

- Node.js 20 ou superior
- npm

Instale as dependências e inicie o servidor:

```bash
npm ci
npm start
```

Abra:

```text
http://localhost:8080
```

Para testar com dois jogadores, abra uma segunda aba ou janela e use outra conta — ou entre como visitante.

## Testes

A suíte usa o test runner nativo do Node.js e cobre:

- todas as linhas vencedoras, empate e partida em andamento;
- criação, listagem e entrada em salas;
- partida rápida;
- jogadas inválidas;
- vitória, empate e placar;
- revanche com troca de símbolos;
- chat;
- expiração do turno;
- desconexão, reconexão e W.O.

Execute:

```bash
node --test
```

Verificações adicionais:

```bash
npm run check:sqlite
```

Com o servidor em execução, o handshake WebSocket pode ser verificado com:

```bash
npm run check:ws101
```

O GitHub Actions executa a instalação limpa, a suíte automatizada e a verificação do SQLite em pushes e pull requests.

## Estrutura

```text
.
├── public/                 # Interface web
├── scripts/                # Diagnósticos de SQLite e WebSocket
├── src/
│   ├── database.js         # Persistência SQLite
│   ├── game.js             # Regras puras do tabuleiro
│   └── roomManager.js      # Salas, turnos e reconexão
├── test/                   # Testes com node:test
├── server.js               # HTTP, autenticação e WebSocket
└── package.json
```

## Limitações e próximos passos

- As salas ativas vivem na memória de um único processo; escalar horizontalmente exigiria estado compartilhado e coordenação dos temporizadores.
- O SQLite é adequado ao escopo atual, mas uma implantação multiusuário maior pediria um banco cliente-servidor e uma estratégia de backup.
- Ainda faltam demonstração pública, capturas de tela e testes automatizados de navegador para o fluxo completo entre duas abas.
- Uma evolução natural é separar o protocolo em mensagens versionadas e adicionar testes de integração HTTP/WebSocket contra o servidor real.

## English summary

Real-time multiplayer tic-tac-toe built with Node.js, Express, WebSocket, and SQLite. The server is authoritative for turns and results, supports public/private rooms, quick match, chat, rematches, independent sessions per browser tab, a 15-second turn timer, and a separate 30-second reconnection grace period.
