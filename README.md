# Amigo Secreto

Sorteio de amigo secreto pelo WhatsApp, sem cadastro e sem senha, pensado para quem tem pouca familiaridade com tecnologia.

- **Organizador:** cria a brincadeira com nomes e WhatsApp, marca quem não pode tirar quem (casais) e sorteia. Depois, toca em "Enviar no WhatsApp" em cada pessoa: o site abre a conversa dela com a mensagem e o link pessoal já escritos.
- **Participante:** toca no link, confirma "É você?", toca no presente e vê quem tirou, com a lista de desejos dessa pessoa. Também conta o que gostaria de ganhar.
- **Ninguém vê os pares**, nem o organizador: o Firestore nega tudo ao navegador e só a função `api` conhece o sorteio.

Projeto Firebase: `amigo-secreto-zap` (Hosting + Firestore em `southamerica-east1` + Functions v2). Endereço: https://amigo-secreto-zap.web.app

## Como funciona por dentro

| Parte | Arquivo |
|---|---|
| Telas (HTML, CSS e JS puros, sem build) | `public/` |
| API (`/api/**` pelo rewrite do Hosting) | `functions/src/api.ts` |
| Sorteio (roda única; várias rodas se as regras exigirem) | `functions/src/sorteio.ts` |
| Validação e textos de erro | `functions/src/regras.ts` |
| Limpeza diária (LGPD) | `functions/src/limpeza.ts` |

**Links:**
- `/o/<id do grupo>`: painel do organizador. O id do grupo (24 caracteres aleatórios) é a chave; quem tem o link administra.
- `/p/<token>`: link pessoal. Mostra só o resultado do dono.

**Aviso de outro aparelho:** cada navegador guarda uma marca própria. Se um link pessoal for confirmado em mais de um aparelho, o dono vê "este link também foi aberto em outro celular ou navegador", e o painel mostra quantos foram. Nada fica bloqueado: só avisa. Isso desencoraja o organizador de espiar os links que ele mesmo mandou.

**Dados:** `groups/{id}` (com `participants/{id}`, onde fica `giftee`) e `links/{token}` → `{ gid, pid }`. Tudo é apagado 30 dias depois da festa, ou 120 dias depois da criação quando não tem data.

## Rodar localmente

```bash
npm --prefix functions install
npm --prefix functions run serve
```

Abre o emulador com o projeto de demonstração `demo-amigo-secreto` em http://localhost:5050 (interface do emulador em http://localhost:4000). Precisa de Java para o emulador do Firestore.

## Publicar

As Functions exigem o plano Blaze. No volume de uma família ou de um grupo de amigos fica dentro da cota grátis. Vale criar um alerta de orçamento no console do Google Cloud.

```bash
firebase deploy
```

## Ideias para depois

- Pergunta anônima ao amigo secreto ("qual seu número de sapato?").
- App Check e limite de criação de grupos por IP, se o site ficar aberto ao público.
- Imagem de prévia (`og:image`) para o link ficar mais bonito no WhatsApp.
