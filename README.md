# 🎁 Amigo Secreto

Sorteio de amigo secreto pelo WhatsApp, **sem cadastro e sem senha**. Feito para famílias e grupos de amigos que moram longe e não conseguem tirar o papelzinho juntos, inclusive para quem tem pouca familiaridade com o celular: letra grande, botões grandes e uma decisão por tela.

**👉 [amigo-secreto-zap.web.app](https://amigo-secreto-zap.web.app)**

<table>
  <tr>
    <td align="center"><img src="docs/prints/1-inicio.png" width="230" alt="Tela inicial"><br><sub>Início</sub></td>
    <td align="center"><img src="docs/prints/2-novo.png" width="230" alt="Formulário com os participantes"><br><sub>Nomes e WhatsApp</sub></td>
    <td align="center"><img src="docs/prints/3-painel.png" width="230" alt="Painel do organizador depois do sorteio"><br><sub>Painel do organizador</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/prints/4-e-voce.png" width="230" alt="Pergunta É você?"><br><sub>"É você?"</sub></td>
    <td align="center"><img src="docs/prints/5-presente.png" width="230" alt="Presente para tocar"><br><sub>Toque no presente</sub></td>
    <td align="center"><img src="docs/prints/6-revelacao.png" width="230" alt="Quem você tirou e a lista de desejos"><br><sub>Quem você tirou</sub></td>
  </tr>
</table>

## Como funciona

### Para quem organiza

1. **Cria a brincadeira** com nome, data da festa, valor do presente e um recado, todos opcionais menos o nome.
2. **Coloca as pessoas** com o WhatsApp de cada uma: celular com DDD, que o campo formata sozinho como `(11) 98765-4321`. No Android dá para escolher direto da agenda. Quem organiza pode participar também.
3. **Marca quem não pode tirar quem**, se precisar: casais, ou pais e filhos pequenos.
4. **Sorteia.** Ninguém fica sabendo os pares, nem quem organizou.
5. **Manda o link de cada um.** O botão "Enviar no WhatsApp" abre a conversa da pessoa com a mensagem e o link pessoal já escritos. Quem não tem WhatsApp recebe o link por "Compartilhar".
6. **Acompanha pelo painel** quem já recebeu, quem já viu quem tirou e quem contou o que gostaria de ganhar. O link fica marcado como enviado, com uma faixa verde no cartão e a hora, assim que você toca em "Enviar no WhatsApp", "Compartilhar" ou "Copiar só o link", e o topo da lista conta quantos faltam. Há um botão para avisar no grupo da família.

O painel tem endereço próprio (`/o/…`), que funciona como a chave de quem organiza. Logo depois de criar, o site sugere mandar esse link para si mesmo no WhatsApp.

### Para quem participa

1. Toca no link que chegou no WhatsApp.
2. Confirma **"É você?"**. Se o link chegou por engano, é só tocar em "Não sou eu".
3. Toca no presente e vê **quem tirou**, junto com o que essa pessoa gostaria de ganhar: gostos, o que não gosta e tamanhos.
4. Conta **o que gostaria de ganhar**, e quem tirou essa pessoa vê.
5. Se quiser, toca em **"Criar meu amigo secreto"**, no fim da página, para fazer um sorteio com outro grupo. O "Voltar" do formulário leva de volta ao link pessoal.

Os links podem ser mandados antes do sorteio: cada um já preenche a lista de desejos e, depois do sorteio, vê o resultado pelo mesmo link.

## Privacidade

- **Ninguém vê os pares.** O navegador não tem acesso ao banco: as regras do Firestore negam tudo, e só a função do servidor sabe quem tirou quem. O painel do organizador nunca recebe essa informação.
- **Cada link é só de uma pessoa.** O token tem 144 bits aleatórios e abre apenas o resultado do dono.
- **Aviso de outro aparelho.** Se um link pessoal for aberto em mais de um celular ou navegador, o dono vê um aviso e o painel mostra quantos foram. Nada é bloqueado, mas fica difícil espiar o link de alguém sem ser notado.
- **Nada fica para sempre.** Uma limpeza diária apaga nomes, telefones e sorteio 30 dias depois da festa, ou 120 dias depois da criação quando não há data.

## Por dentro

```mermaid
flowchart LR
  O["Organizador<br>/o/…"] --> H["Firebase Hosting<br>public/"]
  P["Participante<br>/p/…"] --> H
  H -- "/api/**" --> F["Função api<br>southamerica-east1"]
  F --> D[("Firestore")]
  L["Função limpeza<br>todo dia às 4h"] --> D
```

| Parte | Tecnologia |
|---|---|
| Site | HTML, CSS e JavaScript puros, sem framework e sem build, para abrir rápido em celular antigo |
| Servidor | Cloud Functions 2ª geração (Node 22, TypeScript) em São Paulo |
| Banco | Firestore em São Paulo, fechado para o navegador |
| Hospedagem | Firebase Hosting, com `/api/**` redirecionado para a função |

**Sorteio** ([`sorteio.ts`](functions/src/sorteio.ts)): primeiro tenta uma **roda única** (A → B → C → … → A), para a revelação na festa virar uma corrente em que cada um entrega e o próximo continua. Se as regras de "quem não pode tirar quem" não deixam, aceita várias rodas menores. Se não há jeito, o site avisa antes de salvar a regra. A aleatoriedade vem de `crypto.randomInt`.

**Dados:**

```
groups/{id do grupo}                ← o id é a chave do painel
  └─ participants/{id}              ← nome, telefone, token, desejos, aparelhos, giftee
links/{token}                       ← { gid, pid }: acha a pessoa pelo link
```

**Rotas da API** (todas `POST` com JSON):

| Rota | Quem usa | O que faz |
|---|---|---|
| `/api/groups/create` | organizador | cria o grupo e os links |
| `/api/admin/get` | organizador | dados do painel, sem os pares |
| `/api/admin/update` | organizador | edita informações e pessoas; tirar ou incluir alguém desfaz o sorteio |
| `/api/admin/exclusions` | organizador | regras de quem não pode tirar quem |
| `/api/admin/draw` | organizador | sorteia ou refaz o sorteio |
| `/api/admin/sent` | organizador | marca que o link foi enviado |
| `/api/admin/delete` | organizador | apaga tudo |
| `/api/me` | participante | "é você?" e, confirmado, quem tirou |
| `/api/me/wishes` | participante | salva a lista de desejos |

## Estrutura

```
public/                 site (index.html, app.js, style.css, icone.svg)
functions/src/
  api.ts                rotas da API
  sorteio.ts            algoritmo do sorteio (sem Firebase)
  regras.ts             validação e mensagens de erro (sem Firebase)
  limpeza.ts            limpeza diária
firebase.json           Hosting, rewrite da API e emuladores
firestore.rules         nega todo acesso direto do navegador
docs/prints/            imagens deste README
```

## Rodar localmente

Precisa de Node 22, do [Firebase CLI](https://firebase.google.com/docs/cli) e de Java, para o emulador do Firestore.

```bash
npm --prefix functions install
npm --prefix functions run serve
```

O site abre em http://localhost:5050, com o projeto de demonstração `demo-amigo-secreto`: nada vai para o Firebase de verdade. A interface do emulador fica em http://localhost:4000.

Para testar no celular, use o IP do computador na rede, por exemplo `http://192.168.0.10:5050`, e crie o grupo por esse endereço: os links do painel usam o endereço por onde você entrou.

## Publicar

O projeto usa Cloud Functions, que pedem o plano **Blaze**. No volume de uma família ou de um grupo de amigos, o uso fica dentro da cota grátis; vale criar um alerta de orçamento no Google Cloud.

```bash
firebase deploy
```

Num projeto novo, rode uma vez antes do primeiro deploy, para as imagens antigas das funções não acumularem custo:

```bash
firebase functions:artifacts:setpolicy --location southamerica-east1 --days 1 --force
```

## Ideias para depois

- Pergunta anônima ao amigo secreto ("qual seu número de sapato?").
- App Check e limite de criação de grupos, se o site ficar muito usado.
- Imagem de prévia (`og:image`) para o link aparecer mais bonito no WhatsApp.
