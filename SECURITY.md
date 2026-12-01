# Security policy

Trip Companion holds things people care about: their plans, their money, health details, emergency contacts, photos and voice messages. If you find a way to get at any of it without the trip's invite link, or to break a trip for others, please tell me privately first.

## How to report

- **Preferred**: GitHub private vulnerability reporting. Go to the repository's **Security** tab and press **Report a vulnerability**.
- **Or by email**: neeraj@neerajpal.dev.

Please do not open a public issue, discussion or pull request for a security problem until it is fixed.

Helpful things to include: what the problem is, the steps to show it, what someone could do with it, and the device and browser if it matters. Do not include real invite links, trip keys or creator keys; make a test trip on your own local copy instead (see [CONTRIBUTING.md](CONTRIBUTING.md)).

I will reply within a week, keep you posted while I fix it, and credit you when the fix is released unless you would rather not be named. This is a one-person project, so there is no bug bounty.

## What is in scope

- The worker API in `apps/worker` (everything under `/api/`), including file and map pack downloads.
- Sync: the change log, merging, and anything that lets one device damage or rewrite other people's data.
- Invite links and trip keys, the creator key, and the owner tools that use it.
- Nearby linking between phones (the QR codes, short codes and the direct WebRTC link).
- Data kept on the device (IndexedDB) where another site or app could read it.

Out of scope: things a member can already do by design (anyone with the invite link can read and edit the whole trip; doing what only the creator key should allow is in scope), attacks that need physical access to an unlocked phone, denial of service by flooding, and issues in Cloudflare itself or in third-party services.

## Supported versions

Only the latest code on `main`, which is what runs at https://trip.neerajpal.dev. Fixes are not backported. If you host your own copy, update it from `main` to get fixes.
