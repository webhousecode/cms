# F218 · BID «Log ud overalt» når cms-admin

## Motivation
En person der trykker «Log ud overalt» i BID forbliver i dag logget ind i cms-admin. Bedt om af bid (intercom #103198) på ejerens ja på Decision Board 2/1-2027.

## Scope
Back-channel logout for BID-klienterne `cms` og `cms-fysio-work`. Ikke-mål: mobilappen, selv-hostede installationer uden BID.

## Arkitektur
cms udsteder sit eget `cms-session`-JWT efter BID, så en session afsluttes med et pr.-bruger stempel «sessioner udstedt før X er døde», tjekket hvor sessionen verificeres (proxy og lib/auth). Ruten POST /auth/backchannel-logout validerer BID's logout-token (aud = vores client id).

## Reuse
`@broberg/sso` 0.31.0 (backchannel + tokenStore); ingen egen token-validering.

## Acceptkriterier
Se story-kortet.