// Games and Apps: the kinds of apps as coloured tiles, and Flathub's lists in
// Flathub's order. "Websites" and "Made for you" are kinds of apps too.
import { useEffect } from "preact/hooks";
import { useStore } from "./state";
import { Failed, Notes, Quiet, Rows, Section } from "./parts";
import type { View } from "./types";

const KINDS: { word: string; label: string; tone: string }[] = [
  { word: "graphics", label: "Create", tone: "purple" },
  { word: "office", label: "Work", tone: "teal" },
  { word: "audiovideo", label: "Listen and watch", tone: "magenta" },
  { word: "education", label: "Learn", tone: "brand" },
  { word: "network", label: "Internet", tone: "indigo" },
  { word: "development", label: "Build software", tone: "slate" },
  { word: "healthfitness", label: "Health", tone: "purple" },
  { word: "science", label: "Science", tone: "teal" },
  { word: "utility", label: "Tools", tone: "magenta" },
  { word: "system", label: "Look after your computer", tone: "slate" },
];

/** One of Flathub's lists. */
export function List({ word, label }: { word: string; label: string }) {
  const { ready, lists, loadList } = useStore();
  useEffect(() => {
    if (ready) loadList(word);
  }, [ready, word]);
  const list = lists[word] ?? null;
  if (list === null) return ready ? <Quiet>Getting the list…</Quiet> : null;
  if ("error" in list) return <Failed text={list.error} again={() => loadList(word, true)} />;
  return (
    <>
      <Notes old={list.ok.old_line} />
      {list.ok.apps.length > 0 ? <Rows label={label} apps={list.ok.apps} /> : <p class="empty">Nothing here yet.</p>}
    </>
  );
}

export const Games = () => (
  <>
    <h1 tabIndex={-1}>Games</h1>
    <Section title="Popular on Flathub">
      <List word="game" label="Popular games" />
    </Section>
  </>
);

export function Apps() {
  const { go } = useStore();
  const tile = (key: string, label: string, tone: string, view: View) => (
    <li key={key}>
      <button type="button" class="tile" data-tone={tone} data-open={`tile.${key}`} data-pap-key={`store.kind.${key}`} onClick={() => go(view)}>
        {label}
      </button>
    </li>
  );
  return (
    <>
      <h1 tabIndex={-1}>Apps</h1>
      <ul class="tiles" aria-label="Kinds of apps">
        {KINDS.map((k) => tile(k.word, k.label, k.tone, { kind: "list", word: k.word, label: k.label }))}
        {tile("websites", "Websites", "brand", { kind: "websites" })}
        {tile("made", "Made for you", "navy", { kind: "made" })}
      </ul>
      <Section title="Popular on Flathub">
        <List word="popular" label="Popular apps" />
      </Section>
    </>
  );
}
