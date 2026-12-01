/**
 * The pages that live under "More". On a wide screen they are listed in a second column beside the
 * main navigation, and whichever is chosen opens to the right of it.
 */
export const MORE_PAGES = [
  { to: '/more', title: 'You and the group', detail: 'Your account, who is in the trip, your trips' },
  { to: '/walkie', title: 'Walkie-talkie', detail: 'Hold to talk, for use on the move' },
  { to: '/talk', title: 'Group chat', detail: 'Messages, voice notes and locations' },
  { to: '/nearby', title: 'Nearby, with no internet', detail: 'Link phones on one hotspot' },
  { to: '/lists', title: 'Lists', detail: 'To-dos, packing, documents' },
  { to: '/card', title: 'Emergency card', detail: 'Who you are, blood group, who to call' },
  { to: '/sos', title: 'Emergency', detail: 'SOS, signals, rescue numbers, your location' },
  { to: '/ready', title: 'Ready for no signal?', detail: 'A check before leaving Wi-Fi' },
  { to: '/settings', title: 'Settings', detail: 'Theme, sounds, notifications, backup' },
  { to: '/permissions', title: 'Permissions', detail: 'Microphone, camera, location: check and fix' },
  { to: '/storage', title: 'Storage', detail: 'What is kept here, and freeing space' },
  { to: '/start', title: 'Setup guide', detail: 'The step-by-step tour, again' },
  { to: '/owner', title: 'Owner tools', detail: 'For the person who runs this app' },
] as const;

export const isMorePage = (path: string) => MORE_PAGES.some((p) => p.to === path);

/** Pages with nothing to offer in a saved copy: they talk to the others, or get a phone ready for the trip. */
export const LIVE_ONLY: string[] = ['/walkie', '/nearby', '/sos', '/ready', '/start'];
