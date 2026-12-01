import { canWhatsApp, telLink, whatsAppLink } from '@trek/core';
import { MessageCircle, Phone } from 'lucide-react';

/**
 * One phone number with its two ways of reaching it: an ordinary call over the SIM, and WhatsApp
 * (which works on Wi-Fi or data with no call credit). WhatsApp is only offered for full international numbers.
 */
export function NumberActions({ shown, dial }: { shown: string; dial: string }) {
  const whatsApp = canWhatsApp(dial);
  return (
    <span className="inline-flex overflow-hidden rounded-md border-2 border-ink bg-paper">
      <a href={telLink(dial || shown)} className="tnum inline-flex h-11 items-center gap-2 px-3 font-bold active:bg-wash" aria-label={`Call ${shown}`}>
        <Phone className="size-4 shrink-0" aria-hidden />
        {shown}
      </a>
      {whatsApp && (
        <a href={whatsAppLink(dial)} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-1.5 border-l-2 border-ink px-3 text-sm font-bold active:bg-wash" aria-label={`WhatsApp ${shown}`}>
          <MessageCircle className="size-4 shrink-0" aria-hidden />
          WhatsApp
        </a>
      )}
    </span>
  );
}
