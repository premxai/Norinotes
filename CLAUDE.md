# Norinote (Nori)

A personal job agent, live at https://norinote.xyz. Work in progress and the next steps are in the handoff below: read it first.

@docs/handover/claude-code.md

## Where the rules live

- [ARCHITECTURE.md](ARCHITECTURE.md): read before any change that crosses packages.
- [HANDOVER.md](HANDOVER.md): product, architecture, deploy, safety rules. Where its status notes disagree with the handoff, the handoff is newer.
- [docs/building.md](docs/building.md): package conventions. [docs/nori-handbook.md](docs/nori-handbook.md): Prem's product decisions; add to it when he says "add this to the handbook".

## Working with Prem

- Use simple, plain English. Prefer the simple fix over an elaborate one.
- He is checking every button from scratch to make Nori ready for production. Tell him about problems you notice.
- "Deploy" means live on norinote.xyz, not a preview.

## Commands

```
npm install
npx playwright install chromium
npm run dev                                  # API :4000 and worker, local database, no keys needed
npm run dev --workspace @norinote/landing    # site :3400
ALLOW_REAL_SUBMIT=false node scripts/gate.mjs   # full check; required before a release
```

## Never do these

- Never send a real application, create an employer account or send a real Telegram message while testing. Keep `ALLOW_REAL_SUBMIT=false` locally. Leave the value in `fly.worker.toml` alone: real users' approved applications need it.
- Never reset the production database or delete user data. The API runs migrations when it starts, so read every new migration before deploying.
- Never merge, deploy or force-push without Prem's yes for that specific change.
- Never commit secrets or personal data. This repository is public.
- Never invent résumé facts, solve captchas, or scrape LinkedIn, Indeed or Glassdoor.
