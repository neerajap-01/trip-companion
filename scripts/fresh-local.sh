#!/bin/zsh
# Local testing: a brand-new seeded trip with demo friends. Prints the invite link.
cd "${0:A:h}/.."
rm -f .seed-abc.json
node scripts/seed-abc.ts | grep "Invite link" | sed 's/Invite link: //'
node scripts/seed-demo.ts > /dev/null
