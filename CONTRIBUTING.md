# Contributing

Thanks for helping. This app is used on real trips, often with no signal, so the bar is simple: a change must not lose anyone's data, and it must still work offline.

## Setup

Needs Node 22 or newer (22.18 or newer runs the `.ts` files in `scripts/` directly).

```sh
git clone https://github.com/neerajap-01/trip-companion.git
cd trip-companion
npm install
```

Create `apps/worker/.dev.vars` (it is in `.gitignore`, never commit it):

```
CREATOR_KEY=dev-creator-key
ALLOW_LOCAL_PUSH=1
```

`CREATOR_KEY` is the key needed to create a trip on your local server. `ALLOW_LOCAL_PUSH=1` lets the notification tests use a stand-in push service on your machine; it is never set in production.

Then:

```sh
npm run build                      # build the web app
npm run dev -w @trek/worker        # app + API on http://127.0.0.1:8787
npm run dev -w @trek/web           # optional: live reload on http://127.0.0.1:5173
./scripts/fresh-local.sh           # optional: a local trip with sample data; prints an invite link
```

## Tests

| What | Command | Notes |
| --- | --- | --- |
| Type check | `npm run typecheck` | All workspaces |
| Core logic | `npm test` | Sync, money and history in `packages/core`. Fast, no server needed |
| Server | `npm run test -w @trek/worker` | Needs the local worker running on port 8787 (`npm run dev -w @trek/worker`) and the `.dev.vars` above |
| Browser | `./scripts/e2e.sh` | Builds the app, restarts the local worker, runs the Playwright tests at phone size. Needs zsh and `npx playwright install chromium` once. Pass a file name to run one spec |

GitHub Actions runs the type check, the core tests and the server tests on every pull request. Please run the browser tests yourself if you changed anything a person sees or anything about sync.

If you change sync or money, add a test in `packages/core/test`. Those tests decide whether people's data survives, so they matter most.

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the idea before you spend time on it.
2. Work on a branch, never on `main`. Name it after the change, for example `fix/expense-split-rounding` or `feature/packing-list-sort`.
3. Keep pull requests small and about one thing. Two small pull requests are easier to review than one big one.
4. In the pull request, say what changed, why, and how you tested it. The template has a checklist.
5. For anything you can see in the app, add screenshots at phone width (360 px wide is what the browser tests use).
6. Merging into `main` releases the change to the hosted copy, so `main` must always work.

Issues marked [good first issue](https://github.com/neerajap-01/trip-companion/labels/good%20first%20issue) are a good place to start.

## Code style

- Single quotes, and long lines are fine. Follow how the file around your change is written.
- Do not reformat files or lines you did not change. Do not run Prettier or any other formatter over whole files: it buries the real change in noise.
- React hooks go above every early `return` in a component. A hook after an early return breaks the page (React error #310).
- Words in the app are plain and short, written for someone tired, cold and on a small screen. No jargon.
- Everything must keep working offline. If a feature needs the network, it should say so plainly and wait, not fail.

## Commit messages

Plain words that say what changed for the person using the app, for example "Money: split remainders go to the payer". No special format needed.

## Reporting bugs and asking for features

Use the issue forms: [report a bug](https://github.com/neerajap-01/trip-companion/issues/new?template=bug_report.yml) or [suggest a feature](https://github.com/neerajap-01/trip-companion/issues/new?template=feature_request.yml). For a bug, the device, the browser, whether the app was installed, and whether you were online matter a lot.

Never paste an invite link, a trip key or a creator key in an issue. They work like passwords.

Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence of your contributions

This project is under the [MIT License](LICENSE). By sending a pull request you agree that your contribution is released under the same licence.
