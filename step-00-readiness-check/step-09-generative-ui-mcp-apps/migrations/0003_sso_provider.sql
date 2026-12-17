-- SSO provider table for the @better-auth/sso plugin.
-- Links SSO providers (OIDC/SAML IdPs) to organizations for enterprise single sign-on.
create table "ssoProvider" (
  "id" text not null primary key,
  "issuer" text not null,
  "oidcConfig" text,
  "samlConfig" text,
  "userId" text not null references "user" ("id") on delete cascade,
  "providerId" text not null unique,
  "organizationId" text,
  "domain" text not null
);
