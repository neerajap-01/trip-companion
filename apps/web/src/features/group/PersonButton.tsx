import type { Member } from '@trek/core';
import type { ComponentProps } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { cx } from '@/ui/cx.ts';
import { openEditor } from '../editors.ts';

/**
 * A person's picture that opens their profile when tapped: the same everywhere a picture is shown.
 * Someone else's opens to look at (how they are, ways to reach them); your own opens your details.
 */
export function PersonButton({ member, before, className, ...rest }: { member: Member; /** Something to put away first, such as the sheet the picture sits in. */ before?: () => void } & Omit<ComponentProps<typeof MemberAvatar>, 'member'>) {
  const { me } = useTrip();
  return (
    <button
      type="button"
      aria-label={member.id === me?.id ? 'Open your details' : `Open ${member.name}'s profile`}
      onClick={(event) => {
        event.stopPropagation();
        before?.();
        openEditor({ kind: 'profile', memberId: member.id });
      }}
      className={cx('inline-flex shrink-0 rounded-full active:opacity-70', className)}
    >
      <MemberAvatar member={member} {...rest} />
    </button>
  );
}
