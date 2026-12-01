import { describeDate } from "@trek/core";
import { Download, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { mb } from "@/lib/storage.ts";
import { Notice, Section } from "@/ui/bits.tsx";
import { Button } from "@/ui/Button.tsx";

interface Copy {
  trip: string;
  name: string;
  startDate: string;
  endDate: string;
  madeAt: string;
  bytes: number;
}

const day = (date: string) =>
  date ? `${describeDate(date).day} ${describeDate(date).month}` : "";
const made = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Hand a file to the person: the share sheet where the phone has one for files (iPhone home-screen apps cannot download), a plain download elsewhere. */
async function hand(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: "application/octet-stream" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as Error).name === "AbortError") return; // closed the share sheet: nothing to do
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Owner tools: the saved copies kept on the server. A finished trip becomes one file by itself; this
 * is where the owner sees those files, downloads one to hand to the group, and can make a copy of
 * the open trip early.
 */
export function SavedCopies({
  creatorKey,
  trip,
  unsettled = "",
}: {
  creatorKey: string;
  trip?: { id: string; key: string; name: string };
  /** Who still owes or is owed money in the open trip ("Asha still owes 1,200 INR"), or '' if everyone is settled up. */
  unsettled?: string;
}) {
  const [copies, setCopies] = useState<Copy[] | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [confirming, setConfirming] = useState("");
  const headers = { "X-Creator-Key": creatorKey };

  async function load() {
    try {
      const res = await fetch("/api/admin/archives", { headers });
      if (!res.ok) throw new Error();
      setCopies(((await res.json()) as { copies: Copy[] }).copies);
    } catch {
      setCopies(null);
      setProblem(
        "The list of saved copies could not be loaded. It needs an internet connection.",
      );
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function makeNow() {
    if (!trip) return;
    setBusy("make");
    setProblem("");
    setDone("");
    try {
      const res = await fetch(`/api/trips/${trip.id}/archive`, {
        method: "POST",
        headers: { ...headers, Authorization: `Bearer ${trip.key}` },
      });
      if (!res.ok)
        throw new Error(
          ((await res.json().catch(() => ({}))) as { error?: string }).error,
        );
      setDone(
        `A copy of ${trip.name} as it is now has been saved. The trip itself is untouched.`,
      );
      await load();
    } catch (err) {
      setProblem(
        (err as Error).message ||
          "The copy could not be made. It needs an internet connection.",
      );
    }
    setBusy("");
  }

  async function download(copy: Copy) {
    setBusy(copy.trip);
    setProblem("");
    try {
      const res = await fetch(`/api/admin/archives/${copy.trip}`, { headers });
      if (!res.ok) throw new Error();
      const name =
        copy.name
          .replace(/[^\w-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .toLowerCase() || "trip";
      await hand(await res.blob(), `${name}.triparchive`);
    } catch {
      setProblem(
        `The copy of ${copy.name} could not be downloaded. Check the connection and try again.`,
      );
    }
    setBusy("");
  }

  async function remove(copy: Copy) {
    setBusy(copy.trip);
    setProblem("");
    try {
      const res = await fetch(`/api/admin/archives/${copy.trip}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok) throw new Error();
      setDone(
        `The saved copy of ${copy.name} has been deleted from the server.`,
      );
      setConfirming("");
      await load();
    } catch {
      setProblem(
        `The copy of ${copy.name} could not be deleted. Check the connection and try again.`,
      );
    }
    setBusy("");
  }

  return (
    <Section title="Saved copies of trips">
      <p className="mb-3 text-sm text-ink-soft">
        Two weeks after a trip's last day, the server saves all of it in one
        file (plan, money, chat, photos, voice messages) and deletes everything
        else about the trip. If people are still using the trip, it waits. It
        also stays open until everyone is settled up. Download a file here and send it to the group: anyone can open it in
        this app with{" "}
        <span className="font-semibold text-ink">Open a saved trip</span>, to
        look through, not to change.
      </p>
      {trip && unsettled && (
        <div className="mb-3">
          <Notice tone="warn">
            This trip can't close yet: {unsettled}. Once everyone is settled
            up, it can close.
          </Notice>
        </div>
      )}
      {problem && (
        <div className="mb-3">
          <Notice tone="danger">{problem}</Notice>
        </div>
      )}
      {done && (
        <div className="mb-3">
          <Notice tone="ok">{done}</Notice>
        </div>
      )}
      {copies && copies.length === 0 && (
        <p className="text-sm text-ink-soft">No saved copies yet.</p>
      )}
      {copies && copies.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Saved copies">
          {copies.map((copy) => (
            <li
              key={copy.trip}
              className="rounded-md border-2 border-line bg-paper p-3"
            >
              <p className="font-semibold">{copy.name}</p>
              <p className="text-sm text-ink-soft">
                {[
                  copy.startDate && copy.endDate
                    ? `${day(copy.startDate)} to ${day(copy.endDate)}`
                    : day(copy.startDate),
                  `saved ${made(copy.madeAt)}`,
                  mb(copy.bytes),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {confirming === copy.trip ? (
                <div className="mt-2 rounded-md bg-wash p-3">
                  <p className="text-sm font-semibold">
                    Delete the saved copy of {copy.name}? If the trip has
                    already been cleared, this file is all that is left of it.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      variant="ink"
                      disabled={busy === copy.trip}
                      onClick={() => void remove(copy)}
                    >
                      Yes, delete this copy
                    </Button>
                    <Button onClick={() => setConfirming("")}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    disabled={busy === copy.trip}
                    icon={<Download className="size-4" aria-hidden />}
                    aria-label={`Download the copy of ${copy.name}`}
                    onClick={() => void download(copy)}
                  >
                    {busy === copy.trip ? "Working…" : "Download"}
                  </Button>
                  <Button
                    variant="ghost"
                    icon={<Trash2 className="size-4" aria-hidden />}
                    aria-label={`Delete the copy of ${copy.name}`}
                    onClick={() => setConfirming(copy.trip)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {trip && (
        <div className="mt-3">
          <Button disabled={busy === "make"} onClick={() => void makeNow()}>
            {busy === "make" ? "Saving…" : `Save a copy of ${trip.name} now`}
          </Button>
          <p className="mt-1 text-sm text-ink-soft">
            Makes the file today without ending the trip. A newer copy replaces
            the older one of the same trip.
          </p>
        </div>
      )}
    </Section>
  );
}
