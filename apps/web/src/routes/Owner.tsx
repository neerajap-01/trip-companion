import { describeDate, owesLine, TYPES } from "@trek/core";
import { useLiveQuery } from "dexie-react-hooks";
import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { db } from "@/lib/db.ts";
import { api, ApiError } from "@/lib/api.ts";
import { checkOwnerKey, ownerAct } from "@/lib/owner.ts";
import { clearPin } from "@/lib/pin.ts";
import { commit, forgetTrip, pendingCount } from "@/lib/store.ts";
import { syncNow } from "@/lib/sync.ts";
import { setCurrentTrip, useTrip } from "@/lib/trip.tsx";
import { SavedCopies } from "@/features/owner/SavedCopies.tsx";
import { openFor, unsettledReason, useMoney } from "@/features/money/data.ts";
import { useShow } from "@/features/money/view.ts";
import { MemberAvatar } from "@/ui/avatars.tsx";
import { Notice, Section } from "@/ui/bits.tsx";
import { Button } from "@/ui/Button.tsx";
import { Field, TextInput } from "@/ui/fields.tsx";
import { Screen } from "@/ui/Screen.tsx";
import { toast } from "@/ui/Toast.tsx";

/**
 * Owner tools: the few things only the person who runs this app may do, in one place. The page asks
 * for the creator key each time it is opened and never saves it, so a borrowed phone cannot use it.
 * Everything here is about the trip that is open.
 */
export function Owner() {
  const { tripId, trip, members, me, row, readOnly, memberName } = useTrip();
  const money = useMoney();
  const show = useShow();
  /** The person whose removal is being confirmed (or whose reason it cannot be done is showing). */
  const [removing, setRemoving] = useState("");
  const [typed, setTyped] = useState("");
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmChat, setConfirmChat] = useState(false);
  const [confirmFiles, setConfirmFiles] = useState(false);
  const [nameTyped, setNameTyped] = useState("");
  const [done, setDone] = useState("");
  const coded = members.filter((m) => m.pinHash);
  // Everyone but the owner on this device: the people who can be removed from the trip.
  const others = members.filter((m) => m.id !== me?.id);
  // While anyone still owes or is owed money, the trip cannot be deleted (or closed).
  const unsettled = money
    ? unsettledReason(money, trip.baseCurrency, memberName, show.fmt)
    : "";
  /** Why this person cannot be removed now, or '' if they can. */
  const cannotRemove = (id: string, name: string) => {
    if (!money) return "";
    const open = openFor(money, id, trip.baseCurrency);
    if (open !== 0)
      return `${owesLine(name, open, show.fmt)}. Settle up first, then remove them.`;
    if (money.kittyUsed && money.kittyHolder === id)
      return `${name} carries the kitty. Choose someone else to carry it in Money first, then remove them.`;
    return "";
  };
  // What the trip holds, so it is plain what each action will touch.
  const counts = useLiveQuery(async () => {
    const live = async (type: string) =>
      (
        await db.entities.where("[trip+type]").equals([tripId, type]).toArray()
      ).filter((e) => !e.deleted).length;
    return {
      messages: await live(TYPES.message),
      stops: await live(TYPES.stop),
      expenses: await live(TYPES.expense),
    };
  }, [tripId]);
  const day = (date: string) =>
    `${describeDate(date).day} ${describeDate(date).month}`;
  const dates =
    trip.startDate && trip.endDate
      ? `${day(trip.startDate)} to ${day(trip.endDate)}`
      : trip.startDate
        ? `From ${day(trip.startDate)}, no last day`
        : "No dates set";
  const people =
    members.length === 0 ? "nobody yet" : members.map((m) => m.name).join(", ");
  const n = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`;
  /** Send what is waiting, and say whether it all reached the server (false = no connection: it goes by itself later). */
  async function sent(): Promise<boolean> {
    await syncNow().catch(() => undefined);
    const now = await db.trips.get(tripId);
    return !!now && pendingCount(now) === 0;
  }
  const LATER =
    "Saved on this device. It happens for everyone as soon as this device is back online.";

  async function unlock(event: FormEvent) {
    event.preventDefault();
    setProblem("");
    setBusy("unlock");
    const ok = await checkOwnerKey(typed);
    setBusy("");
    if (ok === "unknown")
      return setProblem(
        "There is no internet, and this device has not confirmed the creator key before. Connect once to open Owner tools here; after that they open offline too.",
      );
    if (ok === "no") return setProblem("That creator key is not right.");
    setKey(typed.trim());
    setTyped("");
  }

  async function removeCode(member: string, name: string) {
    await clearPin(tripId, member);
    toast(`Code removed for ${name}`);
  }

  async function removePerson(id: string, name: string) {
    const setRemoved = (removed: boolean) =>
      commit(tripId, { type: TYPES.member, eid: id, fields: { removed } });
    await setRemoved(true);
    setRemoving("");
    toast(`${name} was removed from ${trip.name}`, {
      label: "Undo",
      run: () => void setRemoved(false),
    });
  }

  async function clearChat() {
    setBusy("chat");
    setDone("");
    setProblem("");
    // Each message is marked deleted, so every phone hides it; the signed request then has the server wipe what they said.
    const messages = (
      await db.entities
        .where("[trip+type]")
        .equals([tripId, TYPES.message])
        .toArray()
    ).filter((e) => !e.deleted);
    if (messages.length > 0)
      await commit(
        tripId,
        messages.map((m) => ({
          type: TYPES.message,
          eid: m.eid,
          fields: { deleted: true },
        })),
      );
    await ownerAct(tripId, key, "clear-chat");
    const removed = `${messages.length} ${messages.length === 1 ? "message was" : "messages were"} removed.`;
    setDone(
      (await sent())
        ? `The chat of ${trip.name} is empty. ${removed}`
        : `The chat of ${trip.name} is empty on this device. ${removed} ${LATER}`,
    );
    setConfirmChat(false);
    setBusy("");
  }

  async function deleteFiles() {
    setBusy("files");
    setDone("");
    setProblem("");
    await ownerAct(tripId, key, "purge-files");
    // This device's own copies go too, so it shows what everyone else will see.
    await db.files.where("[trip+uploaded]").equals([tripId, 1]).delete();
    setDone(
      (await sent())
        ? `The uploaded files of ${trip.name} have been deleted from the server.`
        : `Deleting the uploaded files of ${trip.name}. ${LATER}`,
    );
    setConfirmFiles(false);
    setBusy("");
  }

  async function deleteTrip() {
    setBusy("trip");
    setProblem("");
    await ownerAct(tripId, key, "erase");
    if (await sent()) {
      // The server has deleted it; confirm, then drop this device's copy and open another trip if there is one.
      const gone = await api
        .access(tripId, row.key)
        .then(() => false)
        .catch((err) => err instanceof ApiError && err.status === 404);
      if (gone) {
        await forgetTrip(tripId);
        setCurrentTrip((await db.trips.toArray())[0]?.id ?? null);
        return location.assign("/");
      }
      // Reached the server, yet the trip is still there: it was refused (money still owed, seen there first).
      setProblem(
        `${trip.name} was not deleted. If anyone still owes or is owed money, settle up first, then try again.`,
      );
      setNameTyped("");
      setBusy("");
      return;
    }
    // No connection: it stays here until the request has gone, then is removed from every phone, this one included.
    setDone(
      `${trip.name} will be deleted for everyone as soon as this device is back online. Until then it stays on this device.`,
    );
    setNameTyped("");
    setBusy("");
  }

  if (!key) {
    return (
      <Screen title="Owner tools" back="/more">
        <form onSubmit={unlock} className="more-pane flex flex-col gap-4">
          <p className="text-ink-soft">
            For the person who runs this app. Enter the creator key to continue.
            It is asked for every time and is not saved on this device.
          </p>
          <p className="text-sm text-ink-soft">
            Works with no internet too, on a device that has opened these tools
            online before. What you do offline is sent as soon as the device is
            back online.
          </p>
          <Field label="Creator key">
            {(id) => (
              <TextInput
                id={id}
                type="password"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoCapitalize="none"
                autoComplete="off"
              />
            )}
          </Field>
          {problem && <Notice tone="danger">{problem}</Notice>}
          <Button
            type="submit"
            variant="ink"
            size="lg"
            block
            disabled={!typed.trim() || busy === "unlock"}
            icon={<KeyRound className="size-5" aria-hidden />}
          >
            {busy === "unlock" ? "Checking…" : "Continue"}
          </Button>
        </form>
      </Screen>
    );
  }

  return (
    <Screen title="Owner tools" back="/more">
      <div className="more-pane">
        {/* Which trip all of this is about, said first and in full, so nothing is done to the wrong one. */}
        <section
          className="rounded-lg border-2 border-ink bg-paper p-4"
          aria-label="The trip these tools act on"
        >
          <p className="text-sm font-semibold text-ink-soft">
            These tools act on this trip only
          </p>
          <h2 className="display mt-0.5 text-2xl">{trip.name}</h2>
          <dl className="mt-2 space-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-ink-soft">Dates</dt>
              <dd className="font-semibold">{dates}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-ink-soft">People</dt>
              <dd className="font-semibold">
                {members.length}: {people}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-ink-soft">Holds</dt>
              <dd className="font-semibold">
                {counts
                  ? `${n(counts.stops, "plan", "plans")}, ${n(counts.expenses, "expense", "expenses")}, ${n(counts.messages, "chat message", "chat messages")}`
                  : "…"}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-sm text-ink-soft">
            To work on a different trip, switch to it under More first.
          </p>
        </section>
        {problem && (
          <div className="mt-3">
            <Notice tone="danger">{problem}</Notice>
          </div>
        )}
        {done && (
          <div className="mt-3">
            <Notice tone="ok">{done}</Notice>
          </div>
        )}

        {/* A saved copy is only looked at, so the tools that change a trip are left out for it. */}
        {readOnly && (
          <div className="mt-3">
            <Notice>
              {trip.name} is a saved copy, so there is nothing to change in it.
              The saved copies on the server are below.
            </Notice>
          </div>
        )}
        {!readOnly && (
          <>
            <Section title={`Account codes in ${trip.name}`}>
              {coded.length === 0 ? (
                <p className="text-sm text-ink-soft">
                  Nobody in this trip has locked their account with a code.
                </p>
              ) : (
                <>
                  <p className="mb-2 text-sm text-ink-soft">
                    Remove a forgotten code so that person can sign in again and
                    set a new one.
                  </p>
                  <ul
                    className="divide-y divide-line border-y border-line"
                    aria-label="Accounts locked with a code"
                  >
                    {coded.map((m) => (
                      <li
                        key={m.id}
                        className="flex min-h-14 items-center gap-3 py-2"
                      >
                        <MemberAvatar member={m} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">
                            {m.name}
                          </span>
                          {m.phone && (
                            <span className="block text-sm text-ink-soft">
                              {m.phone}
                            </span>
                          )}
                        </span>
                        <Button
                          onClick={() => void removeCode(m.id, m.name)}
                          aria-label={`Remove the code for ${m.name}`}
                        >
                          Remove code
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>

            <Section title={`People in ${trip.name}`}>
              {others.length === 0 ? (
                <p className="text-sm text-ink-soft">
                  Nobody else has joined yet.
                </p>
              ) : (
                <>
                  <p className="mb-2 text-sm text-ink-soft">
                    Remove someone who is no longer part of the trip. Their
                    name stays on what they already added.
                  </p>
                  <ul
                    className="divide-y divide-line border-y border-line"
                    aria-label="People in the trip"
                  >
                    {others.map((m) => {
                      const reason = cannotRemove(m.id, m.name);
                      return (
                        <li key={m.id} className="py-2">
                          <div className="flex min-h-12 items-center gap-3">
                            <MemberAvatar member={m} size="sm" />
                            <span className="min-w-0 flex-1 truncate font-semibold">
                              {m.name}
                            </span>
                            {removing !== m.id && (
                              <Button
                                onClick={() => (setDone(""), setRemoving(m.id))}
                                aria-label={`Remove ${m.name} from the trip`}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                          {removing === m.id &&
                            (reason ? (
                              <div className="mt-2">
                                <Notice tone="warn">
                                  <p>{reason}</p>
                                  <Button
                                    className="mt-2"
                                    onClick={() => setRemoving("")}
                                  >
                                    OK
                                  </Button>
                                </Notice>
                              </div>
                            ) : (
                              <div className="mt-2 rounded-md bg-wash p-3">
                                <p className="font-semibold">
                                  Remove {m.name} from {trip.name}?
                                </p>
                                <p className="mt-0.5 text-sm text-ink-soft">
                                  They disappear from the group, and their
                                  phone leaves the trip. Their name stays on old
                                  expenses and messages.
                                </p>
                                <div className="mt-3 flex flex-wrap gap-2">
                                  <Button
                                    variant="ink"
                                    onClick={() =>
                                      void removePerson(m.id, m.name)
                                    }
                                  >
                                    Yes, remove {m.name}
                                  </Button>
                                  <Button onClick={() => setRemoving("")}>
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            ))}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </Section>

            <Section title="Group chat">
              <p className="mb-3 text-sm text-ink-soft">
                Empties the chat of{" "}
                <span className="font-semibold text-ink">{trip.name}</span> for
                everyone in it and wipes the messages from the server, voice
                messages included. This cannot be undone.
              </p>
              {confirmChat ? (
                <div className="rounded-md bg-wash p-3">
                  <p className="font-semibold">
                    Remove{" "}
                    {counts
                      ? n(counts.messages, "message", "messages")
                      : "every message"}{" "}
                    from {trip.name}?
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {dates}. {members.length}{" "}
                    {members.length === 1 ? "person" : "people"}: {people}.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="ink"
                      disabled={busy === "chat"}
                      onClick={() => void clearChat()}
                    >
                      {busy === "chat"
                        ? "Clearing…"
                        : `Yes, clear the chat of ${trip.name}`}
                    </Button>
                    <Button onClick={() => setConfirmChat(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button onClick={() => (setDone(""), setConfirmChat(true))}>
                  Clear the chat of {trip.name}
                </Button>
              )}
            </Section>

            <Section title="Voice messages and photos">
              <p className="mb-3 text-sm text-ink-soft">
                Deletes every voice message recording and receipt photo that{" "}
                <span className="font-semibold text-ink">{trip.name}</span> has
                uploaded, to free space on the server. The messages and expenses
                stay; their recordings and photos will no longer open. A phone
                may keep its own copy for up to a week. This cannot be undone.
              </p>
              {confirmFiles ? (
                <div className="rounded-md bg-wash p-3">
                  <p className="font-semibold">
                    Delete the uploaded files of {trip.name}?
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {dates}. {members.length}{" "}
                    {members.length === 1 ? "person" : "people"}: {people}.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="ink"
                      disabled={busy === "files"}
                      onClick={() => void deleteFiles()}
                    >
                      {busy === "files"
                        ? "Deleting…"
                        : `Yes, delete the files of ${trip.name}`}
                    </Button>
                    <Button onClick={() => setConfirmFiles(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button onClick={() => (setDone(""), setConfirmFiles(true))}>
                  Delete the uploaded files of {trip.name}
                </Button>
              )}
            </Section>

            <SavedCopies
              creatorKey={key}
              trip={{ id: tripId, key: row.key, name: trip.name }}
              unsettled={trip.endDate ? unsettled : ""}
            />

            <Section title="Delete this trip">
              <p className="mb-3 text-sm text-ink-soft">
                Deletes{" "}
                <span className="font-semibold text-ink">{trip.name}</span> (
                {dates}) for all {members.length}{" "}
                {members.length === 1 ? "person" : "people"} in it:{" "}
                {counts
                  ? `${n(counts.stops, "plan", "plans")}, ${n(counts.expenses, "expense", "expenses")}, ${n(counts.messages, "chat message", "chat messages")}`
                  : "the plan, the money, the chat"}{" "}
                and every file. Each phone removes its copy the next time it is
                online. This cannot be undone.
              </p>
              {/* Money still owed holds it back: the server refuses too. */}
              {unsettled ? (
                <Notice tone="warn">
                  This trip can't be deleted yet: {unsettled}. Once everyone is
                  settled up, it can be deleted.
                </Notice>
              ) : (
                <>
                  <Field
                    label={`Type the trip's name to confirm: ${trip.name}`}
                  >
                    {(id) => (
                      <TextInput
                        id={id}
                        value={nameTyped}
                        onChange={(e) => setNameTyped(e.target.value)}
                        autoComplete="off"
                      />
                    )}
                  </Field>
                  <Button
                    variant="ink"
                    className="mt-3 !bg-[#c8102e]"
                    disabled={
                      nameTyped.trim() !== trip.name.trim() || busy === "trip"
                    }
                    onClick={() => void deleteTrip()}
                  >
                    {busy === "trip"
                      ? "Deleting…"
                      : `Delete ${trip.name} for everyone`}
                  </Button>
                </>
              )}
            </Section>
          </>
        )}
        {readOnly && <SavedCopies creatorKey={key} />}
      </div>
    </Screen>
  );
}
