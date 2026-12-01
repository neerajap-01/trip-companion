/**
 * Web links kept with a plan entry. When one is added with a connection, the server reads the page
 * once and returns its title and site name, which are saved with the entry so they still show with
 * no signal. With no connection the link is kept as it is, and stays tappable.
 */
import type { StopLink } from '@trek/core';
import { db } from './db.ts';

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;

/** Every web address in a piece of text, in order, without a full stop or comma stuck to the end. */
export const findUrls = (text: string): string[] => [...new Set((text.match(URL_IN_TEXT) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')))];

export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** A link ready to save: with its title if the page could be read, otherwise just where it points. */
export async function describeLink(trip: string, url: string): Promise<StopLink> {
  const plain: StopLink = { url, title: '', site: siteOf(url) };
  if (!navigator.onLine) return plain;
  try {
    const row = await db.trips.get(trip);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`/api/trips/${trip}/link-preview`, { method: 'POST', signal: controller.signal, headers: { Authorization: `Bearer ${row?.key ?? ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    clearTimeout(timer);
    if (!res.ok) return plain;
    const found = (await res.json()) as { title?: string; site?: string };
    return { url, title: (found.title ?? '').slice(0, 200), site: (found.site || plain.site).slice(0, 80) };
  } catch {
    return plain;
  }
}

/** What was copied or shared, sorted into the parts of a note: a title, the text, and any links in it. */
export function noteFrom(input: { title?: string; text?: string; url?: string }): { title: string; text: string; urls: string[] } {
  const text = (input.text ?? '').trim();
  const urls = findUrls([input.url ?? '', text].join(' '));
  // What is left of the text once the bare links are taken out is the note itself.
  const body = urls.reduce((rest, u) => rest.split(u).join(''), text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const given = (input.title ?? '').trim();
  const lines = body.split('\n');
  const firstLine = given || lines[0]?.trim() || (urls[0] ? siteOf(urls[0]) : '');
  const title = firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine;
  // A first line that became the title (whole) is not repeated in the note under it.
  const rest = !given && lines[0]?.trim() === title ? lines.slice(1).join('\n').trim() : body;
  return { title, text: rest, urls };
}
