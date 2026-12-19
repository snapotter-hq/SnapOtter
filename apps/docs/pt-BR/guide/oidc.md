---
description: "Configure o Single Sign-On com OpenID Connect. Guias passo a passo para Keycloak, Authentik, Google, Microsoft Entra ID (Azure AD), Okta e outros provedores OIDC."
i18n_source_hash: c9233949fd39
i18n_provenance: human
i18n_output_hash: fea55dd69f5f
---

# OIDC / Single Sign-On {#oidc-single-sign-on}

O SnapOtter oferece suporte a OpenID Connect (OIDC) para single sign-on. Os usuários podem fazer login com um provedor de identidade externo, como Keycloak, Authentik, Google ou Microsoft Entra ID, em vez de (ou junto com) a autenticação local por usuário/senha.

::: tip Veja também
[SAML SSO](/pt-BR/guide/saml) | [Provisionamento SCIM](/pt-BR/guide/scim) | [Usuários, Papéis e Permissões](/pt-BR/guide/users-roles)
:::

## Início rápido {#quick-start}

Adicione estas variáveis de ambiente ao seu `docker-compose.yml`:

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    environment:
      EXTERNAL_URL: "https://photos.example.com"
      OIDC_ENABLED: "true"
      OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm"
      OIDC_CLIENT_ID: "snapotter"
      OIDC_CLIENT_SECRET: "your-secret-here"
```

A URI de redirecionamento do seu provedor é sempre:

```
${EXTERNAL_URL}/api/auth/oidc/callback
```

Por exemplo, se `EXTERNAL_URL` for `https://photos.example.com`, configure a URI de redirecionamento do seu provedor como `https://photos.example.com/api/auth/oidc/callback`.

## Referência de configuração {#configuration-reference}

| Variável | Padrão | Descrição |
|---|---|---|
| `OIDC_ENABLED` | `false` | Habilita o login OIDC. Um botão "Entrar com SSO" aparece na página de login. |
| `OIDC_ISSUER_URL` | | URL do issuer do provedor. Deve suportar OIDC Discovery (`/.well-known/openid-configuration`). |
| `OIDC_CLIENT_ID` | | ID do cliente OAuth registrado com seu provedor. |
| `OIDC_CLIENT_SECRET` | | Segredo do cliente OAuth. |
| `OIDC_SCOPES` | `openid profile email` | Lista de escopos a solicitar, separados por espaço. |
| `OIDC_AUTO_CREATE_USERS` | `true` | Cria automaticamente uma conta de usuário local no primeiro login OIDC. |
| `OIDC_DEFAULT_ROLE` | `user` | Papel atribuído a usuários OIDC criados automaticamente. Um de `admin`, `editor` ou `user`. |
| `OIDC_AUTO_LINK_USERS` | `false` | Vincula uma identidade OIDC a um usuário local existente se o endereço de e-mail corresponder. |
| `OIDC_PROVIDER_NAME` | | Nome de exibição mostrado no botão de login (por exemplo, "Keycloak", "Google"). Se vazio, o botão diz "SSO". |
| `OIDC_CLOCK_TOLERANCE` | `30` | Tolerância de desvio de relógio em segundos para validação de token. |
| `OIDC_USERNAME_CLAIM` | `preferred_username` | Claim do token de ID usada como nome de usuário para novas contas. |
| `OIDC_RP_LOGOUT` | `true` | Encerra a sessão no provedor quando um usuário sai do SnapOtter. Defina como `false` para manter a sessão do provedor aberta. Em uma máquina compartilhada, deixá-la aberta permite que a próxima pessoa entre direto na conta do usuário anterior. |
| `OIDC_POST_LOGOUT_URL` | `${EXTERNAL_URL}/login` | Para onde o provedor envia o navegador após o logout. Normalmente precisa ser registrada no provedor como URI de redirecionamento pós-logout. |
| `EXTERNAL_URL` | | A URL pública onde o SnapOtter está acessível. Obrigatória para que o OIDC construa a URI de redirecionamento correta. |
| `COOKIE_SECRET` | gerado automaticamente | Segredo para assinar os cookies de sessão. Defina isto explicitamente ao executar várias réplicas. |

## Guias de provedores {#provider-guides}

### Keycloak {#keycloak}

1. Crie um novo realm (ou use um existente).
2. Vá para **Clients** e crie um novo cliente:
   - **Client ID**: `snapotter`
   - **Client authentication**: On (confidential)
   - **Authentication flow**: Standard flow (Authorization Code)
3. Na aba **Settings** do cliente, defina **Valid redirect URIs** como sua URL de callback (por exemplo, `https://photos.example.com/api/auth/oidc/callback`).
4. Copie o **Client secret** da aba **Credentials**.
5. Defina `OIDC_ISSUER_URL` como `https://keycloak.example.com/realms/your-realm`.

### Authentik {#authentik}

1. Na interface de administração, vá para **Applications > Providers** e crie um novo **OAuth2/OpenID Provider**.
   - **Client type**: Confidential
   - **Redirect URIs**: Sua URL de callback
   - **Signing key**: Selecione uma chave existente ou crie uma
2. Crie uma **Application** e vincule-a ao provedor.
3. Copie o **Client ID** e o **Client Secret** das configurações do provedor.
4. Defina `OIDC_ISSUER_URL` como `https://authentik.example.com/application/o/snapotter/` (a barra final importa).

### Google {#google}

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/).
2. Crie um projeto (ou selecione um existente).
3. Navegue até **APIs & Services > OAuth consent screen** e configure-o.
4. Vá para **APIs & Services > Credentials** e crie um **OAuth 2.0 Client ID**:
   - **Application type**: Web application
   - **Authorized redirect URIs**: Sua URL de callback
5. Copie o **Client ID** e o **Client secret**.
6. Defina `OIDC_ISSUER_URL` como `https://accounts.google.com`.
7. Defina `OIDC_USERNAME_CLAIM` como `email` (o Google não fornece `preferred_username`).

### Azure AD / Entra ID {#azure-ad-entra-id}

1. No portal do Azure, vá para **Microsoft Entra ID > App registrations > New registration**.
2. Nomeie o aplicativo como "SnapOtter". Em **Redirect URI**, selecione a plataforma **Web** e informe sua URL de callback (por exemplo, `https://photos.example.com/api/auth/oidc/callback`). Não escolha **Single-page application**: o SnapOtter se autentica com um segredo de cliente, que o Entra ID rejeita em registros SPA.
3. Copie o **Application (client) ID** e o **Directory (tenant) ID** da página **Overview**.
4. Vá para **Certificates & secrets > New client secret** e copie imediatamente o **Value** do segredo. Ele é exibido apenas uma vez, e o Secret ID ao lado não é o segredo.
5. Defina `OIDC_ISSUER_URL` como `https://login.microsoftonline.com/<tenant-id>/v2.0`, usando o Directory (tenant) ID da etapa 3.
6. Deixe `OIDC_USERNAME_CLAIM` no valor padrão. O Entra ID fornece `preferred_username`, então a substituição por `email` do guia do Google não é necessária aqui.

Sempre use o ID do seu tenant na URL do issuer, não `common` nem `organizations`. Esses endpoints multi-tenant anunciam o template literal `{tenantid}` como issuer, o que falha na validação do OIDC Discovery.

::: warning
O `preferred_username` do Entra ID acompanha o user principal name, que muda quando um usuário é renomeado ou movido para outro tenant. O SnapOtter lê a claim uma única vez, no primeiro login, então a conta mantém seu nome de usuário original depois disso. Os logins continuam funcionando de qualquer maneira: usuários recorrentes são identificados pelo subject estável do token, não pelo nome de usuário.
:::

Mudar para o Entra ID não desativa o login por senha. Veja [Desabilitando o login local](#disabling-local-login).

### Okta e outros provedores {#okta-and-other-providers}

Qualquer provedor que ofereça suporte a OIDC Discovery funciona da mesma maneira: crie um cliente web confidencial com sua URL de callback e aponte `OIDC_ISSUER_URL` para o issuer. No Okta, crie um aplicativo com o método de login **OIDC - OpenID Connect** e o tipo **Web Application** e, em seguida, use seu domínio Okta como issuer (por exemplo, `https://your-company.okta.com`).

O SnapOtter não mapeia grupos do provedor de identidade para papéis. Novos usuários SSO recebem `OIDC_DEFAULT_ROLE`, os administradores alteram os papéis em **Settings > Users**, e solicitar claims de grupo via `OIDC_SCOPES` não tem efeito.

## Provisionamento de usuários {#user-provisioning}

### Criação automática {#auto-create}

Quando `OIDC_AUTO_CREATE_USERS` é `true` (o padrão), uma conta de usuário local é criada na primeira vez que alguém faz login via OIDC. O nome de usuário é obtido da claim especificada por `OIDC_USERNAME_CLAIM`, e o papel é definido como `OIDC_DEFAULT_ROLE`.

Se ocorrer uma colisão de nome de usuário, um sufixo numérico é anexado (por exemplo, `jane` vira `jane_2`).

### Vinculação automática {#auto-link}

Quando `OIDC_AUTO_LINK_USERS` é `true`, o SnapOtter vincula uma identidade OIDC a uma conta local existente se os endereços de e-mail corresponderem. Isso é útil quando você tem contas de usuário pré-criadas e quer que elas comecem a usar SSO sem perder seus dados.

::: warning 
Habilite a vinculação automática apenas se você confiar que seu provedor OIDC verifica os endereços de e-mail. Um e-mail não verificado poderia permitir que alguém assumisse a conta de outro usuário.
:::

### Desabilitando o login local {#disabling-local-login}

O OIDC não desabilita o login local por usuário/senha. Ambos os métodos permanecem disponíveis. Os administradores ainda podem fazer login com credenciais locais caso o provedor OIDC esteja inacessível.

## Sair {#signing-out}

Sair do SnapOtter sempre exclui a sessão local e limpa o cookie de sessão. Por padrão, o SnapOtter também envia o navegador ao `end_session_endpoint` do provedor, então a sessão no provedor de identidade também termina.

Defina `OIDC_RP_LOGOUT` como `false` para pular esse logout no provedor. A sessão local ainda é destruída. Isso serve para uma máquina pessoal, em que sair do SnapOtter não deve também desconectar você do Microsoft, Google ou do portal da empresa. Não desative em uma máquina compartilhada ou quiosque: a sessão do provedor continua válida, então a próxima pessoa que clicar em **Entrar com SSO** cai na conta do usuário anterior sem digitar credenciais.

`OIDC_POST_LOGOUT_URL` controla para onde o provedor envia o navegador após encerrar sua sessão. O padrão é `${EXTERNAL_URL}/login`. A maioria dos provedores só redireciona para uma URI registrada neles, então adicione o valor lá antes de configurá-lo. Se o provedor rejeitar a URI, ele mostra a própria página de erro, e o SnapOtter não pode interceptá-la porque o logout local já foi concluído.

## Certificados autoassinados {#self-signed-certificates}

Se o seu provedor OIDC usa um certificado autoassinado ou de uma CA privada, monte o pacote da CA no contêiner e aponte `NODE_EXTRA_CA_CERTS` para ele:

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    volumes:
      - ./my-ca.pem:/etc/ssl/certs/custom-ca.pem:ro
    environment:
      NODE_EXTRA_CA_CERTS: /etc/ssl/certs/custom-ca.pem
      OIDC_ENABLED: "true"
      OIDC_ISSUER_URL: "https://auth.internal.example.com/realms/myrealm"
      OIDC_CLIENT_ID: "snapotter"
      OIDC_CLIENT_SECRET: "your-secret-here"
```

::: danger 
Não defina `NODE_TLS_REJECT_UNAUTHORIZED=0`. Isso desabilita toda a verificação TLS e é um risco de segurança.
:::

## Emissores com http sem criptografia {#plain-http-issuers}

O SnapOtter só aceita uma URL de emissor `http://` quando o `EXTERNAL_URL` também é http sem criptografia, o que serve para uma configuração de teste local ou em LAN. Nesse caso, a descoberta, a troca do código de login e os tokens trafegam pela rede sem criptografia, então o SnapOtter registra um aviso na inicialização com o host do emissor. Com um `EXTERNAL_URL` `https://`, um emissor http é recusado no login e o aviso de inicialização informa isso. Em ambos os casos, a solução é servir seu provedor de identidade por https.

## Solução de problemas {#troubleshooting}

### Incompatibilidade de URI de redirecionamento {#redirect-uri-mismatch}

O erro mais comum. Verifique estas diferenças entre o que seu provedor espera e o que o SnapOtter envia:

- `http` vs `https` - o esquema deve corresponder exatamente
- Barra final - alguns provedores são rigorosos quanto a isso
- Número da porta - inclua a porta se ela não for padrão
- Caminho - deve ser `/api/auth/oidc/callback`

Confira novamente `EXTERNAL_URL`. Ele deve corresponder à URL que os usuários digitam no navegador.

### UNABLE_TO_VERIFY_LEAF_SIGNATURE {#unable-to-verify-leaf-signature}

O provedor OIDC está usando um certificado no qual o Node.js não confia. Veja [Certificados autoassinados](#self-signed-certificates) acima.

### Erros de desvio de relógio {#clock-skew-errors}

Se o relógio do seu servidor e o relógio do provedor OIDC estiverem fora de sincronia, a validação do token pode falhar. Aumente `OIDC_CLOCK_TOLERANCE` (o padrão é 30 segundos). Uma solução melhor é rodar NTP em ambas as máquinas.

### "OIDC provider unreachable" {#oidc-provider-unreachable}

O SnapOtter busca o documento de discovery do provedor na inicialização e durante o login. Verifique:

- Resolução de DNS de dentro do contêiner Docker (`docker exec snapotter nslookup auth.example.com`)
- Regras de firewall entre o contêiner e o provedor
- O valor de `OIDC_ISSUER_URL` - ele deve ser acessível a partir do servidor, não apenas do seu navegador

### Claims ausentes {#missing-claims}

Se os nomes de usuário ou e-mails estiverem vazios após o login, seu provedor pode não estar retornando as claims esperadas. Verifique:

- Os escopos configurados em `OIDC_SCOPES` incluem `profile` e `email`
- O provedor está configurado para incluir a claim especificada em `OIDC_USERNAME_CLAIM` no token de ID
- Alguns provedores exigem configuração explícita de mapper/escopo para liberar as claims
